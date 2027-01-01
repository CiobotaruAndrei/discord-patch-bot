import test from "node:test";
import assert from "node:assert/strict";

import { createModerationCaseRepository } from "../../features/moderation/moderationCaseRepository.js";
import { createSanctionNotice, sanctionNoticePayload, type AnnouncedSanction } from "../../features/moderation/sanctionNotice.js";
import { inLanguage } from "../../shared/language/botLanguage.js";
import { moderationCaseStore } from "../moderationCaseStore.js";
import { itemAt } from "../itemAt.js";

const NOW = new Date("2026-12-28T12:00:00Z");
const LATER = new Date("2027-01-04T12:00:00Z");

function announced(overrides: Partial<AnnouncedSanction> = {}): AnnouncedSanction {
  return { sanction: "ban", reason: "spam", appliedAt: NOW, expiresAt: LATER, ...overrides };
}

function harness(overrides: Partial<Parameters<typeof createSanctionNotice>[0]> = {}) {
  const store = moderationCaseStore();
  const steps: string[] = [];
  const notice = createSanctionNotice({
    cases: createModerationCaseRepository(store),
    guild: { id: "g1", name: "Serverul meu" },
    userId: "u1",
    logger: () => undefined,
    sendPrivately: async payload => {
      steps.push(`dm:${payload.components.length ? "cu-buton" : "fara-buton"}`);
      return { delete: async () => { steps.push("dm-retras"); } };
    },
    currentBanReason: async () => "spam | moderator m1",
    ...overrides
  });
  return { store, steps, notice };
}

test("mesajul privat spune ce sanctiune, de ce si pana cand, in limba serverului", () => {
  const seconds = LATER.getTime() / 1000;
  const romanian = sanctionNoticePayload(announced(), "Serverul meu", "c1");
  assert.match(romanian.content, new RegExp(`banat de pe serverul \\*\\*Serverul meu\\*\\* pana <t:${seconds}:F>`));
  assert.match(romanian.content, /scrie aici `\/contest`, alege serverul/);
  assert.match(romanian.content, /Motiv:\n> spam/);
  assert.match(JSON.stringify(romanian.components), /moderation-appeal:open:c1/);
  assert.match(sanctionNoticePayload(announced({ expiresAt: null }), "S", null).content, /banat permanent/);
  assert.match(sanctionNoticePayload(announced({ sanction: "warn", warningCount: 3, reason: undefined }), "S", null).content, /avertisment.*3 in total[\s\S]*nu a scris un motiv/);
  assert.match(inLanguage("en", () => sanctionNoticePayload(announced(), "S", "c1")).content, /You were banned from/);
});

test("daca sanctiunea nu a putut fi inregistrata, mesajul nu trimite spre o contestatie imposibila", () => {
  const payload = sanctionNoticePayload(announced(), "S", null);
  assert.deepEqual(payload.components, []);
  assert.doesNotMatch(payload.content, /contest/i);
});

test("la ban, inregistrarea si mesajul privat vin inainte de actiune", async () => {
  const { store, steps, notice } = harness();
  const outcome = await notice.removeAnnounced(announced(), async () => {
    assert.equal(store.records.length, 1, "fara inregistrare, ban-ul temporar ar ramane permanent");
    steps.push("ban");
  });
  assert.deepEqual(outcome, { told: true, canAppeal: true });
  assert.deepEqual(steps, ["dm:cu-buton", "ban"]);
  assert.deepEqual(itemAt(store.records, 0).liftAt, LATER);
  assert.equal(itemAt(store.records, 0).banReason, "spam | moderator m1");
});

test("motivul din Discord este retinut si pentru un ban permanent, ca o contestatie sa nu ridice alt ban", async () => {
  const { store, notice } = harness();
  await notice.removeAnnounced(announced({ expiresAt: null }), async () => undefined);
  assert.equal(itemAt(store.records, 0).liftAt, null);
  assert.equal(itemAt(store.records, 0).banReason, "spam | moderator m1");
});

test("daca Discord refuza ban-ul, mesajul trimis este retras si nu ramane nicio debanare programata", async () => {
  const { store, steps, notice } = harness();
  await assert.rejects(() => notice.removeAnnounced(announced(), async () => { throw new Error("Missing Permissions"); }), /Missing Permissions/);
  assert.deepEqual(steps, ["dm:cu-buton", "dm-retras"]);
  assert.deepEqual(store.records, []);
});

test("mesajele private inchise nu opresc sanctiunea, iar moderatorul afla", async () => {
  const { store, notice } = harness({ sendPrivately: async () => { throw new Error("Cannot send messages to this user"); } });
  let applied = false;
  assert.deepEqual(await notice.removeAnnounced(announced(), async () => { applied = true; }), { told: false, canAppeal: true });
  assert.equal(applied, true);
  assert.equal(store.records.length, 1);
});

test("cand baza de date nu raspunde, ban-ul nu se aplica, dar kick-ul si avertismentul da", async () => {
  const broken = { ...moderationCaseStore(), updateOne: async () => { throw new Error("Mongo picat"); } };
  const { steps, notice } = harness({ cases: createModerationCaseRepository(broken) });
  await assert.rejects(() => notice.removeAnnounced(announced(), async () => { steps.push("ban"); }), /Mongo picat/);
  await notice.removeAnnounced(announced({ sanction: "kick", expiresAt: null }), async () => { steps.push("kick"); });
  assert.deepEqual(await notice.announceApplied(announced({ sanction: "warn", expiresAt: null })), { told: true, canAppeal: false });
  assert.deepEqual(steps, ["dm:fara-buton", "kick", "dm:fara-buton"]);
});

async function settled(condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 50 && !condition(); turn++) await new Promise(resolve => setImmediate(resolve));
}

function failingFirst(times: number, work: () => Promise<void>): () => Promise<void> {
  let left = times;
  return async () => {
    if (left-- > 0) throw new Error("Mongo picat");
    await work();
  };
}

test("inregistrarea unui ban esuat dispare dupa ce revine baza de date, altfel banul dinainte nu s-ar mai ridica", async () => {
  const store = moderationCaseStore();
  const cases = createModerationCaseRepository(store);
  const pauses: number[] = [];
  const { notice } = harness({
    cases: { ...cases, discard: id => discard(id) },
    wait: async pause => { pauses.push(pause); }
  });
  let caseId = "";
  const attempt = failingFirst(3, () => cases.discard(caseId));
  const discard = (id: string): Promise<void> => { caseId = id; return attempt(); };
  await assert.rejects(() => notice.removeAnnounced(announced(), async () => { throw new Error("Discord picat"); }), /Discord picat/);
  await settled(() => store.records.length === 0);
  assert.deepEqual(store.records, []);
  assert.deepEqual(pauses, [1_000, 5_000, 30_000]);
});

test("motivul unui ban reusit este salvat si daca baza de date raspunde abia mai tarziu", async () => {
  const store = moderationCaseStore();
  const cases = createModerationCaseRepository(store);
  let failed = false;
  const { notice } = harness({
    cases: { ...cases, rememberBanReason: async (id, reason) => {
      if (!failed) { failed = true; throw new Error("Mongo picat"); }
      await cases.rememberBanReason(id, reason);
    } },
    wait: async () => undefined
  });
  assert.deepEqual(await notice.removeAnnounced(announced(), async () => undefined), { told: true, canAppeal: true });
  await settled(() => itemAt(store.records, 0).banReason !== null);
  assert.equal(itemAt(store.records, 0).banReason, "spam | moderator m1");
});
