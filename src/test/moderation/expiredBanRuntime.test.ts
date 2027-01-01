import test from "node:test";
import assert from "node:assert/strict";

import { createGuildLanguages } from "../../shared/language/guildLanguage.js";
import { createExpiredBanRuntime } from "../../features/moderation/expiredBanRuntime.js";
import { moderationCaseStore } from "../moderationCaseStore.js";

const NOW = new Date("2026-12-28T12:00:00Z");
const PAST = new Date("2026-12-28T11:58:00Z");

function banCase(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    _id: "c1", guildName: "Serverul meu", guildId: "g1", userId: "u1", sanction: "ban", reason: "", appliedAt: new Date("2026-12-21T12:00:00Z"),
    expiresAt: PAST, liftAt: PAST, banReason: "spam | moderator m1", warningId: null, appealStatus: "none", appealText: "", ...overrides
  };
}

function harness(records: Record<string, unknown>[], bans: { reason?: string; remove?: () => Promise<unknown> } = {}) {
  const store = moderationCaseStore(records);
  const removed: string[] = [];
  const alerts: string[] = [];
  const runtime = createExpiredBanRuntime({
    ModerationCaseModel: store,
    guildLanguages: createGuildLanguages(async () => null),
    logger: () => undefined,
    adminAlert: async (_kind, _title, _body, guildId, subject) => { alerts.push(`${guildId}:${subject}`); },
    now: () => NOW
  });
  const guild = {
    id: "g1",
    bans: {
      fetch: async () => ({ reason: bans.reason ?? "spam | moderator m1" }),
      remove: bans.remove ?? (async (userId: string) => { removed.push(userId); })
    }
  };
  return { store, removed, alerts, run: (guilds = [guild]) => runtime.liftExpired({ guilds: { cache: { values: () => guilds.values() } } }) };
}

test("ban-ul temporar expirat este ridicat o singura data", async () => {
  const { store, removed, run } = harness([banCase(), banCase({ _id: "c2", userId: "u2", liftAt: new Date("2027-01-01T00:00:00Z") })]);
  await run();
  await run();
  assert.deepEqual(removed, ["u1"], "ban-ul care nu a expirat ramane");
  assert.equal(store.records[0].liftAt, null);
});

test("un ban dat ulterior nu este ridicat de termenul celui vechi", async () => {
  const newer = harness([banCase(), banCase({ _id: "c2", liftAt: null, appliedAt: new Date("2026-12-25T12:00:00Z") })]);
  await newer.run();
  assert.deepEqual(newer.removed, [], "al doilea /ban, permanent, il inlocuieste pe primul");
  assert.equal(newer.store.records[0].liftAt, null);

  const manual = harness([banCase()], { reason: "banat manual din Discord" });
  await manual.run();
  assert.deepEqual(manual.removed, []);
});

test("un al doilea /ban care a esuat nu anuleaza termenul primului", async () => {
  const unfinished = banCase({ _id: "c2", banReason: null, expiresAt: null, liftAt: null, appliedAt: new Date("2026-12-25T12:00:00Z") });
  const { removed, run } = harness([banCase(), unfinished]);
  await run();
  assert.deepEqual(removed, ["u1"], "altfel banul temporar ramane permanent");

  const planned = harness([banCase({ liftAt: new Date("2027-01-10T12:00:00Z") }), { ...unfinished, expiresAt: PAST, liftAt: PAST }]);
  await planned.run();
  assert.deepEqual(planned.removed, [], "termenul comenzii esuate nu scurteaza banul in vigoare");
});

test("un ban nou al carui motiv nu a putut fi retinut se ridica la termen, desi unul vechi avea acelasi motiv", async () => {
  const finished = banCase({ _id: "c0", liftAt: null, appliedAt: new Date("2026-12-01T12:00:00Z"), expiresAt: new Date("2026-12-02T12:00:00Z") });
  const { removed, run } = harness([finished, banCase({ banReason: null })]);
  await run();
  assert.deepEqual(removed, ["u1"]);
});

test("cineva debanat deja nu produce alerta", async () => {
  const { store, alerts, run } = harness([banCase()], { remove: async () => { throw Object.assign(new Error("Unknown Ban"), { code: 10026 }); } });
  await run();
  assert.deepEqual(alerts, []);
  assert.equal(store.records[0].liftAt, null);
});

test("o debanare refuzata de Discord anunta adminii si se reincearca peste o ora", async () => {
  const { store, alerts, run } = harness([banCase()], { remove: async () => { throw Object.assign(new Error("Missing Permissions"), { code: 50013 }); } });
  await run();
  await run();
  assert.deepEqual(alerts, ["g1:u1"]);
  assert.deepEqual(store.records[0].liftAt, new Date("2026-12-28T13:00:00Z"));
});

test("un server indisponibil nu blocheaza debanarile de pe celelalte", async () => {
  const { store, removed, run } = harness([banCase({ _id: "c0", guildId: "plecat", userId: "u0", liftAt: new Date("2026-12-28T11:00:00Z") }), banCase()]);
  await run();
  assert.deepEqual(removed, ["u1"]);
  assert.deepEqual(store.records[0].liftAt, new Date("2026-12-28T13:00:00Z"));
});
