import test from "node:test";
import assert from "node:assert/strict";

import { createAntiRaidRuntime } from "../../features/anti-raid/antiRaidRuntime.js";
import { createRaidIncidentRepository } from "../../features/anti-raid/antiRaidIncidentRepository.js";
import { raidIncidentStore } from "./raidIncidentStore.js";
import { createGuildLanguages } from "../../shared/language/guildLanguage.js";

import type { RaidGuildPort } from "../../features/anti-raid/antiRaidIntervention.js";
import { recordOf } from "../../shared/unknownValues.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

const T0 = Date.parse("2026-08-01T12:00:00.000Z");

function harness(options: {
  thresholds?: Record<string, unknown> | null;
  enabled?: boolean;
  resolvable?: boolean;
  dryRun?: boolean;
  ownerId?: string;
  approvedStructure?: boolean;
  trustedBots?: string[];
  guildIds?: readonly string[];
  settingsReadable?: () => boolean;
} = {}) {
  const model = raidIncidentStore();
  const incidents = createRaidIncidentRepository(model);
  const locked: string[] = [];
  const sanctions: Array<{ userId: string; step: string }> = [];
  const published: string[] = [];
  let approvalChecks = 0;
  let clock = T0;

  const baselineCalls: string[] = [];
  const guild: RaidGuildPort = {
    id: "g1",
    freezeStructureBaseline: async () => { baselineCalls.push("freeze"); return true; },
    releaseStructureBaseline: async () => { baselineCalls.push("release"); return true; },
    refreshStructureBaseline: async () => { baselineCalls.push("refresh"); return true; },
    lockChannel: async channelId => { locked.push(channelId); return { locked: true, previousSendMessages: true }; },
    unlockChannel: async () => true,
    applySanction: async (userId, step) => { sanctions.push({ userId, step }); return { applied: true, retryable: false, error: null }; },
    purgeMessages: async () => ({ deleted: 0, unreachable: 0 }),
    publish: async body => { published.push(body); return undefined; },
    alertOwner: async body => { published.push(body); return undefined; }
  };

  const guildLanguages = createGuildLanguages(async () => null);
  const runtime = createAntiRaidRuntime({
    logger: () => undefined,
    guildLanguages,
    RaidIncidentModel: model,
    readGuildSettings: async () => options.settingsReadable?.() === false ? Promise.reject(new Error("baza de date nu raspunde")) : ({ antiRaidTrustedBotIds: options.trustedBots ?? [], antiRaidThresholds: options.thresholds ?? null, antiRaidEnabled: options.enabled !== false, antiRaidDryRunEnabled: options.dryRun === true }),
    isGuildOwner: async (_guildId, actorId) => options.ownerId === actorId,
    consumeStructureApproval: async () => {
      approvalChecks += 1;
      return options.approvedStructure === true;
    },
    guildIds: () => options.guildIds ?? [],
    resolveGuild: async () => (options.resolvable === false ? null : guild),
    now: () => clock
  });

  return {
    runtime,
    guildLanguages,
    incidents,
    model,
    baselineCalls,
    locked,
    sanctions,
    published,
    guildPort: guild,
    approvalCount: () => approvalChecks,
    advance: (ms: number) => { clock += ms; },
    clockAt: () => clock
  };
}

function message(overrides: Record<string, unknown> = {}) {
  return {
    actorId: "u1", bot: false, channelId: "c1", content: "reclama ieftina",
    mentionCount: 0, attachmentCount: 0, at: T0,
    ...overrides
  };
}

test("setarile citite pe sarite nu transforma simularea in sanctiuni reale si nu acuza un bot de incredere", async () => {
  for (const [dryRun, trustedBots] of [[true, []], [false, ["u1"]]] as const) {
    for (let failing = 0; failing < 12; failing += 1) {
      let reads = 0;
      const setup = harness({ dryRun, enabled: !dryRun, trustedBots: [...trustedBots], settingsReadable: () => { reads += 1; return reads !== failing; } });
      for (let second = 0; second < 5; second += 1) await setup.runtime.observeMessage("g1", message({ bot: !dryRun, at: T0 + second * 1_000 }));
      assert.deepEqual(setup.sanctions, [], `citirea ${failing} a esuat`);
    }
  }
});

test("un mesaj obisnuit nu deschide niciun incident", async () => {
  const setup = harness();
  const outcome = await setup.runtime.observeMessage("g1", message({ content: "salut tuturor" }));

  assert.deepEqual(outcome, { kind: "quiet" });
  assert.equal(setup.model.records.length, 0);
});

test("un mesaj fara autor e ignorat, fara sa atinga detectorul", async () => {
  const setup = harness();
  const outcome = await setup.runtime.observeMessage("g1", message({ actorId: "" }));

  assert.deepEqual(outcome, { kind: "ignored" });
});

test("trei mesaje identice deschid un incident, il blocheaza si sanctioneaza autorul", async () => {
  const setup = harness();
  await setup.runtime.observeMessage("g1", message({ at: T0 }));
  await setup.runtime.observeMessage("g1", message({ at: T0 + 1_000 }));
  const outcome = await setup.runtime.observeMessage("g1", message({ at: T0 + 2_000 }));

  assert.equal(outcome.kind, "opened");
  assert.equal(outcome.kind === "opened" && outcome.participants.includes("u1"), true);
  assert.match(outcome.kind === "opened" ? outcome.reason : "", /mesaje identice/);
  assert.deepEqual(setup.locked, ["c1"]);
  assert.deepEqual(setup.sanctions, [{ userId: "u1", step: "mute" }]);
  assert.match(itemAt(setup.published, 0), /raid confirmat/);
});

test("al doilea val nu deschide un incident nou, ci alimenteaza pe cel activ", async () => {
  const setup = harness();
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));

  const outcome = await setup.runtime.observeMessage("g1", message({ actorId: "u2", content: "alt spam", at: T0 + 3_000 }));

  assert.equal(outcome.kind, "existing");
  assert.equal((await setup.incidents.history("g1")).length, 1, "un al doilea incident ar imparti lockdown-ul in doua");
});

test("modificarile de structura declanseaza incidentul si numesc motivul", async () => {
  const setup = harness();
  await setup.runtime.observeStructureChange("g1", "c1", { id: "mod-1", bot: false });
  await setup.runtime.observeStructureChange("g1", "c2", { id: "mod-1", bot: false });
  const outcome = await setup.runtime.observeStructureChange("g1", "c3", { id: "mod-1", bot: false });

  assert.equal(outcome.kind, "opened");
  assert.match(outcome.kind === "opened" ? outcome.reason : "", /canale create ori sterse/);
  assert.deepEqual(setup.sanctions, [{ userId: "mod-1", step: "mute" }]);
});

test("o modificare de structura cu autor neconfirmat e ignorata", async () => {
  const setup = harness();
  const outcome = await setup.runtime.observeStructureChange("g1", "c1");

  assert.deepEqual(outcome, { kind: "ignored" });
  assert.equal(setup.model.records.length, 0);
});

test("un bot intrat in timpul unui raid confirmat primeste direct ban", async () => {
  const setup = harness();
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));
  setup.sanctions.length = 0;

  const outcome = await setup.runtime.observeBotJoin("g1", "bot-nou");

  assert.equal(outcome.kind, "existing");
  assert.deepEqual(setup.sanctions, [{ userId: "bot-nou", step: "ban" }]);
});

test("un bot intrat fara raid activ nu e atins", async () => {
  const setup = harness();
  const outcome = await setup.runtime.observeBotJoin("g1", "bot-nou");

  assert.deepEqual(outcome, { kind: "quiet" });
  assert.deepEqual(setup.sanctions, []);
});

test("isRaidConfirmed devine adevarat abia dupa confirmare si redevine fals dupa inchidere", async () => {
  const setup = harness();
  assert.equal(await setup.runtime.isRaidConfirmed("g1"), false);

  await setup.incidents.open({ guildId: "g1", triggerReason: "suspiciune" }, new Date(T0));
  assert.equal(await setup.runtime.isRaidConfirmed("g1"), false, "o simpla suspiciune nu suspenda moderation-guard");

  const incident = await setup.incidents.active("g1");
  await setup.incidents.advance(requiredText(incident?._id), "suspected", "containment", new Date(T0));
  assert.equal(await setup.runtime.isRaidConfirmed("g1"), true);

  await setup.incidents.advance(requiredText(incident?._id), "containment", "resolved", new Date(T0));
  assert.equal(await setup.runtime.isRaidConfirmed("g1"), false, "dupa inchidere, celelalte protectii reintra in functiune");
});

test("pragurile stramte ale ownerului schimba momentul confirmarii", async () => {
  const setup = harness({ thresholds: { identicalMessages: 2 } });
  await setup.runtime.observeMessage("g1", message({ at: T0 }));
  const outcome = await setup.runtime.observeMessage("g1", message({ at: T0 + 1_000 }));

  assert.equal(outcome.kind, "opened", "cu prag de 2, al doilea mesaj identic declanseaza deja");
});

test("cand serverul nu poate fi rezolvat, incidentul se salveaza dar nu se pretinde ca s-a intervenit", async () => {
  const setup = harness({ resolvable: false });
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));

  assert.equal((await setup.incidents.active("g1")) !== null, true, "incidentul ramane persistat pentru o incercare ulterioara");
  assert.deepEqual(setup.locked, []);
  assert.deepEqual(setup.sanctions, []);
});

test("tick continua un incident existent si nu inventeaza unul nou", async () => {
  const setup = harness();
  assert.deepEqual(await setup.runtime.tick("g1"), { kind: "quiet" });

  await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const outcome = await setup.runtime.tick("g1");

  assert.equal(outcome.kind, "existing");
  assert.equal((await setup.incidents.active("g1"))?.stage, "containment", "tick-ul impinge incidentul mai departe");
});

test("doua servere au detectoare separate", async () => {
  const setup = harness();
  await setup.runtime.observeMessage("g1", message({ at: T0 }));
  await setup.runtime.observeMessage("g2", message({ at: T0 + 1_000 }));
  const outcome = await setup.runtime.observeMessage("g2", message({ at: T0 + 2_000 }));

  assert.equal(outcome.kind, "quiet", "mesajele de pe alt server nu se aduna in acelasi cos");
  assert.equal(setup.model.records.length, 0);
});

test("detectorul unui server linistit e uitat, deci memoria nu creste cu fiecare server", async () => {
  const setup = harness();
  await setup.runtime.observeMessage("g1", message({ at: T0 }));
  await setup.runtime.observeMessage("g1", message({ at: T0 + 1_000 }));

  setup.advance(20 * 60_000);
  const outcome = await setup.runtime.observeMessage("g1", message({ at: setup.clockAt() }));

  assert.deepEqual(outcome, { kind: "quiet" }, "dupa liniste prelungita, semnalele vechi nu mai conteaza");
});

test("identitatea de bot se pastreaza pentru fiecare participant, nu doar pentru autorul ultimului mesaj", async () => {
  const setup = harness({ thresholds: { identicalMessages: 2 } });
  await setup.runtime.observeMessage("g1", message({ actorId: "bot-spam", bot: true, content: "cumpara acum", at: T0 }));
  await setup.runtime.observeMessage("g1", message({ actorId: "bot-spam", bot: true, content: "cumpara acum", at: T0 + 1_000 }));
  await setup.runtime.observeMessage("g1", message({ actorId: "om", bot: false, content: "cumpara acum", at: T0 + 2_000 }));
  await setup.runtime.observeMessage("g1", message({ actorId: "om", bot: false, content: "cumpara acum", at: T0 + 3_000 }));

  const incident = await setup.incidents.active("g1");
  const bot = incident?.participants.find(entry => entry.userId === "bot-spam");
  const human = incident?.participants.find(entry => entry.userId === "om");

  assert.equal(bot?.bot, true, "un bot observat mai devreme nu are voie sa intre in scara umana mute/timeout");
  assert.equal(human?.bot, false);
  assert.ok(setup.sanctions.some(entry => entry.userId === "bot-spam" && entry.step === "ban"));
  assert.ok(setup.sanctions.some(entry => entry.userId === "om" && entry.step === "mute"));
});

test("modul dry-run configurat de owner ajunge pe incidentul deschis automat", async () => {
  const setup = harness({ enabled: false, dryRun: true });
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));

  const incident = await setup.incidents.active("g1");
  assert.equal(incident?.dryRun, true, "fara asta, /start anti-raid-dry-run nu ar avea niciun efect asupra incidentelor reale");
  assert.deepEqual(setup.locked, []);
  assert.deepEqual(setup.sanctions, []);
});

test("sweep-ul impinge incidentele active si le ignora pe cele inchise", async () => {
  const setup = harness();
  await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const closed = await setup.incidents.open({ guildId: "g2", triggerReason: "spam" }, new Date(T0));
  await setup.incidents.advance(requiredText(closed?._id), "suspected", "resolved", new Date(T0));

  const driven = await setup.runtime.sweep();

  assert.deepEqual(driven, ["g1"], "fara un ciclu periodic, un incident ramane blocat cand atacul se opreste");
  assert.equal((await setup.incidents.active("g1"))?.stage, "containment");
});

test("fara activare explicita, detectorul nu acumuleaza nimic (audit, F-24)", async () => {
  const setup = harness({ enabled: false });

  for (let index = 0; index < 5; index += 1) {
    const outcome = await setup.runtime.observeMessage("g1", {
      actorId: "spammer",
      bot: false,
      channelId: "chan-1",
      content: "acelasi mesaj",
      mentionCount: 0,
      attachmentCount: 0,
      at: T0 + index * 1000
    });
    assert.deepEqual(outcome, { kind: "ignored" });
  }

  assert.equal(await setup.incidents.active("g1"), null, "niciun incident nu se deschide cat timp anti-raid nu e pornit");
});

test("modul de testare dry-run tine detectorul activ chiar fara /start anti-raid", async () => {
  const setup = harness({ enabled: false, dryRun: true });

  const outcome = await setup.runtime.observeMessage("g1", {
    actorId: "spammer",
    bot: false,
    channelId: "chan-1",
    content: "acelasi mesaj",
    mentionCount: 0,
    attachmentCount: 0,
    at: T0
  });

  assert.notDeepEqual(outcome, { kind: "ignored" });
});

test("un bot adaugat in raid: botul e participant, iar cel care l-a adaugat e sanctionat si numit (F-33)", async () => {
  const setup = harness();
  const stripped: Array<{ userId: string }> = [];
  setup.guildPort.findBotAdder = async () => "vinovat";
  setup.guildPort.stripElevatedRoles = async (userId: string) => {
    stripped.push({ userId });
    return { removed: ["Admin"], blocked: ["Integrare"] };
  };

  await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const incident = await setup.incidents.active("g1");
  await setup.incidents.advance(requiredText(incident?._id), "suspected", "confirmed", new Date(T0));

  await setup.runtime.observeBotJoin("g1", "bot-9");

  assert.deepEqual(stripped, [{ userId: "vinovat" }], "autorul pierde rolurile ridicate, nu doar botul e banat");
  const message = setup.published.find(entry => entry.includes("<@vinovat>")) ?? "";
  assert.match(message, /<@bot-9>/, "incidentul numeste si botul, si autorul");
  assert.match(message, /Roluri eliminate: Admin/);
  assert.match(message, /NU au putut fi eliminate: Integrare/);
});

test("fara autor identificabil in Audit Log, botul e tratat dar nu se sanctioneaza nimeni la intamplare (F-33)", async () => {
  const setup = harness();
  const stripped: string[] = [];
  setup.guildPort.findBotAdder = async () => null;
  setup.guildPort.stripElevatedRoles = async (userId: string) => {
    stripped.push(userId);
    return { removed: [], blocked: [] };
  };

  await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const incident = await setup.incidents.active("g1");
  await setup.incidents.advance(requiredText(incident?._id), "suspected", "confirmed", new Date(T0));

  await setup.runtime.observeBotJoin("g1", "bot-9");

  assert.deepEqual(stripped, []);
});

test("schimbarea pragurilor rebuildeaza detectorul, chiar pe un server activ (review #943)", async () => {
  let stored: Record<string, unknown> | null = { identicalMessages: 50 };
  const model = raidIncidentStore();
  const incidents = createRaidIncidentRepository(model);
  const runtime = createAntiRaidRuntime({
    guildIds: () => [],
    isGuildOwner: async () => false,
    consumeStructureApproval: async () => false,
    logger: () => undefined,
    guildLanguages: createGuildLanguages(async () => null),
    RaidIncidentModel: model,
    readGuildSettings: async () => ({ antiRaidThresholds: stored, antiRaidEnabled: true }),
    resolveGuild: async () => null,
    now: () => T0
  });

  for (let index = 0; index < 4; index += 1) {
    await runtime.observeMessage("g1", {
      actorId: "spammer", bot: false, channelId: "chan-1", content: "identic",
      mentionCount: 0, attachmentCount: 0, at: T0 + index * 100
    });
  }
  assert.equal(await incidents.active("g1"), null, "cu pragul la 50 nu se deschide nimic");

  stored = { identicalMessages: 2 };
  for (let index = 0; index < 3; index += 1) {
    await runtime.observeMessage("g1", {
      actorId: "spammer", bot: false, channelId: "chan-1", content: "identic",
      mentionCount: 0, attachmentCount: 0, at: T0 + 1000 + index * 100
    });
  }

  assert.notEqual(await incidents.active("g1"), null, "pragul nou se aplica imediat, nu dupa 10 minute de inactivitate");
});

test("incidentul NU se inchide cat timp restaurarea structurii cere interventia ownerului (F-32)", async () => {
  const setup = harness();
  setup.guildPort.restoreStructure = async () => ({ complete: false, blocked: 2 });

  await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const incident = await setup.incidents.active("g1");
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "suspected", "confirmed", new Date(T0));
  await setup.incidents.advance(id, "confirmed", "containment", new Date(T0));
  await setup.incidents.advance(id, "containment", "cleanup", new Date(T0));
  await setup.incidents.advance(id, "cleanup", "recovery", new Date(T0));
  setup.advance(60 * 60_000);

  await setup.runtime.tick("g1");

  const after = await setup.incidents.read(id);
  assert.equal(after?.stage, "recovery", "un server ramas deteriorat nu poate fi marcat rezolvat");
  assert.ok(setup.published.some(entry => entry.includes("2 operatiuni cer interventia ownerului")));
});

test("cu structura restaurata complet, incidentul se inchide (F-32)", async () => {
  const setup = harness();
  setup.guildPort.restoreStructure = async () => ({ complete: true, blocked: 0 });

  await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const incident = await setup.incidents.active("g1");
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "suspected", "confirmed", new Date(T0));
  await setup.incidents.advance(id, "confirmed", "containment", new Date(T0));
  await setup.incidents.advance(id, "containment", "cleanup", new Date(T0));
  await setup.incidents.advance(id, "cleanup", "recovery", new Date(T0));
  setup.advance(60 * 60_000);

  await setup.runtime.tick("g1");

  assert.equal((await setup.incidents.read(id))?.stage, "resolved");
});

test("snapshotul structurii se captureaza la trecerea in containment, inainte de lockdown (F-31)", async () => {
  const setup = harness();
  const captured: string[] = [];
  setup.guildPort.captureStructureSnapshot = async (incidentId: string) => {
    assert.deepEqual(setup.locked, [], "snapshotul trebuie luat INAINTE sa blocam canale");
    captured.push(incidentId);
    return undefined;
  };

  await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const incident = await setup.incidents.active("g1");
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "suspected", "confirmed", new Date(T0));

  await setup.runtime.tick("g1");

  assert.deepEqual(captured, [id]);
});

test("modificarile de structura facute de owner nu deschid incident (F-36)", async () => {
  const setup = harness({ ownerId: "owner-1" });

  for (const resourceId of ["c1", "c2", "c3"]) {
    const outcome = await setup.runtime.observeStructureChange("g1", resourceId, { id: "owner-1", bot: false }, { surface: "channel", action: "delete" });
    assert.deepEqual(outcome, { kind: "ignored" }, "ownerul isi reorganizeaza serverul, nu il ataca");
  }

  assert.equal(setup.model.records.length, 0);
});

test("o modificare de structura cu aprobare activa e consumata si nu devine semnal (F-36)", async () => {
  const setup = harness({ approvedStructure: true });

  for (const resourceId of ["c1", "c2", "c3"]) {
    const outcome = await setup.runtime.observeStructureChange("g1", resourceId, { id: "mod-1", bot: false }, { surface: "channel", action: "delete" });
    assert.deepEqual(outcome, { kind: "ignored" });
  }

  assert.equal(setup.approvalCount(), 3, "aprobarea se verifica INAINTE de inregistrarea semnalului, pentru fiecare modificare");
  assert.equal(setup.model.records.length, 0, "o operatiune aprobata nu are voie sa fie tratata ca raid");
});

test("fara aprobare, aceleasi trei modificari deschid incidentul (F-36)", async () => {
  const setup = harness({ approvedStructure: false });

  await setup.runtime.observeStructureChange("g1", "c1", { id: "mod-1", bot: false }, { surface: "channel", action: "delete" });
  await setup.runtime.observeStructureChange("g1", "c2", { id: "mod-1", bot: false }, { surface: "channel", action: "delete" });
  const outcome = await setup.runtime.observeStructureChange("g1", "c3", { id: "mod-1", bot: false }, { surface: "channel", action: "delete" });

  assert.equal(outcome.kind, "opened");
});

test("un atacator al carui nume se afla tarziu nu scapa, iar tot ce a creat este trecut in incident", async () => {
  const setup = harness();
  const change = (resourceId: string, at: number) =>
    setup.runtime.observeStructureChange("g1", resourceId, { id: "mod-1", bot: false }, { surface: "channel", action: "create", at });

  await change("c1", T0);
  setup.advance(18_000);
  await change("c2", T0 + 9_000);
  setup.advance(9_000);
  const outcome = await change("c3", T0 + 18_000);

  assert.equal(outcome.kind, "opened", "schimbarile au fost facute in 18 secunde, chiar daca autorul ultimei s-a aflat dupa 27");
  assert.deepEqual((await setup.incidents.active("g1"))?.raidCreatedChannelIds, ["c1", "c2", "c3"]);
});

test("doua canale si un rol nu declanseaza un raid fals prin runtime (F-36)", async () => {
  const setup = harness();

  await setup.runtime.observeStructureChange("g1", "c1", { id: "mod-1", bot: false }, { surface: "channel", action: "create" });
  await setup.runtime.observeStructureChange("g1", "c2", { id: "mod-1", bot: false }, { surface: "channel", action: "create" });
  const outcome = await setup.runtime.observeStructureChange("g1", "r1", { id: "mod-1", bot: false }, { surface: "role", action: "create" });

  assert.notEqual(outcome.kind, "opened", "pragul e 3 canale SAU 3 roluri, nu 3 modificari amestecate");
});

test("pe calea garzii de structura, suprafata si actiunea reale ajung la anti-raid (review PR #965)", async () => {
  const setup = harness();

  await setup.runtime.observeStructureChange("g1", "r1", { id: "mod-1", bot: false }, { surface: "role", action: "delete", approvalChecked: true });
  await setup.runtime.observeStructureChange("g1", "r2", { id: "mod-1", bot: false }, { surface: "role", action: "delete", approvalChecked: true });
  const outcome = await setup.runtime.observeStructureChange("g1", "r3", { id: "mod-1", bot: false }, { surface: "role", action: "delete", approvalChecked: true });

  assert.equal(outcome.kind, "opened");
  assert.match(outcome.kind === "opened" ? outcome.reason : "", /roluri create ori sterse/,
    "fara suprafata propagata, evenimentele de rol cadeau pe channel-structure");
});

test("cand garda a verificat deja aprobarea, anti-raid nu mai consuma inca una (review PR #965)", async () => {
  const setup = harness({ approvedStructure: true });

  const outcome = await setup.runtime.observeStructureChange(
    "g1",
    "c1",
    { id: "mod-1", bot: false },
    { surface: "channel", action: "delete", approvalChecked: true }
  );

  assert.equal(setup.approvalCount(), 0, "a doua cautare de aprobare putea consuma o aprobare de create pentru aceeasi resursa");
  assert.notEqual(outcome.kind, "ignored", "semnalul trebuie inregistrat: garda deja a stabilit ca nu era autorizat");
});

test("un participant deja cunoscut care continua raidul reseteaza perioada de siguranta (F-38)", async () => {
  const setup = harness({ thresholds: { identicalMessages: 2, identicalWindowMs: 60_000 } });

  await setup.runtime.observeMessage("g1", message({ actorId: "u1", content: "cumpara acum ieftin" }));
  const opened = await setup.runtime.observeMessage("g1", message({ actorId: "u1", content: "cumpara acum ieftin", at: T0 + 1_000 }));
  assert.equal(opened.kind, "opened");

  const incidentId = requiredText(opened.kind === "opened" ? opened.incidentId : undefined);
  const before = (await setup.incidents.read(incidentId))?.lastActivityAt;

  setup.advance(10 * 60_000);
  await setup.runtime.observeMessage("g1", message({ actorId: "u1", content: "salut tuturor", at: setup.clockAt() }));

  const after = (await setup.incidents.read(incidentId))?.lastActivityAt;
  assert.ok(
    after && before && new Date(after).getTime() > new Date(before).getTime(),
    "un raid care continua prin aceiasi participanti ajungea prematur in recovery, fiindca nimic nu marca activitatea"
  );
});

test("un mesaj al cuiva strain de incident NU prelungeste perioada de siguranta (F-38)", async () => {
  const setup = harness({ thresholds: { identicalMessages: 2, identicalWindowMs: 60_000 } });

  await setup.runtime.observeMessage("g1", message({ actorId: "u1", content: "cumpara acum ieftin" }));
  const opened = await setup.runtime.observeMessage("g1", message({ actorId: "u1", content: "cumpara acum ieftin", at: T0 + 1_000 }));
  const incidentId = requiredText(opened.kind === "opened" ? opened.incidentId : undefined);
  const before = (await setup.incidents.read(incidentId))?.lastActivityAt;

  setup.advance(10 * 60_000);
  await setup.runtime.observeMessage("g1", message({ actorId: "strain", content: "ce faceti?", at: setup.clockAt() }));

  const after = (await setup.incidents.read(incidentId))?.lastActivityAt;
  assert.equal(
    new Date(after ?? 0).getTime(),
    new Date(before ?? 0).getTime(),
    "conversatia obisnuita a altcuiva nu are voie sa tina lockdown-ul activ la nesfarsit"
  );
});

test("un mesaj obisnuit al altcuiva NU prelungeste incidentul doar fiindca fereastra e inca declansata (review PR #970)", async () => {
  const setup = harness({ thresholds: { identicalMessages: 2, identicalWindowMs: 300_000 }, resolvable: false });

  await setup.runtime.observeMessage("g1", message({ actorId: "u1", content: "cumpara acum ieftin" }));
  const opened = await setup.runtime.observeMessage("g1", message({ actorId: "u1", content: "cumpara acum ieftin", at: T0 + 1_000 }));
  const incidentId = requiredText(opened.kind === "opened" ? opened.incidentId : undefined);
  const before = (await setup.incidents.read(incidentId))?.lastActivityAt;

  setup.advance(60_000);
  await setup.runtime.observeMessage("g1", message({ actorId: "trecator", content: "ce faceti pe aici", at: setup.clockAt() }));

  const after = (await setup.incidents.read(incidentId))?.lastActivityAt;
  assert.equal(
    new Date(after ?? 0).getTime(),
    new Date(before ?? 0).getTime(),
    "verdict.triggered descrie toata fereastra retinuta, nu mesajul curent: legat de el, orice trecator amana recovery-ul"
  );
});

test("baseline-ul e inghetat la deschiderea incidentului, nu la confirmare (N-02)", async () => {
  const setup = harness();

  await setup.runtime.observeMessage("g1", message({ at: T0 }));
  await setup.runtime.observeMessage("g1", message({ at: T0 + 1_000 }));
  const outcome = await setup.runtime.observeMessage("g1", message({ at: T0 + 2_000 }));

  assert.equal(outcome.kind, "opened");
  assert.ok(setup.baselineCalls.includes("freeze"), "resursele distruse inaintea confirmarii se pierd daca baseline-ul nu e inghetat la primul semnal");
});

test("un al doilea semnal pe acelasi incident nu reingheta baseline-ul (N-02)", async () => {
  const setup = harness();
  await setup.runtime.observeMessage("g1", message({ at: T0 }));
  await setup.runtime.observeMessage("g1", message({ at: T0 + 1_000 }));
  await setup.runtime.observeMessage("g1", message({ at: T0 + 2_000 }));
  const dupaPrimul = setup.baselineCalls.filter(entry => entry === "freeze").length;

  await setup.runtime.observeMessage("g1", message({ at: T0 + 3_000 }));
  await setup.runtime.observeMessage("g1", message({ at: T0 + 4_000 }));

  assert.equal(dupaPrimul, 1, "inghetarea se face la deschiderea incidentului");
  assert.equal(setup.baselineCalls.filter(entry => entry === "freeze").length, dupaPrimul,
    "semnalele urmatoare din acelasi incident nu au voie sa reingheta, altfel referinta s-ar muta in timpul raidului");
});

test("mesajele proprietarului nu deschid un raid pe care nimeni nu il poate sanctiona", async () => {
  const setup = harness({ ownerId: "owner-1" });
  for (const offset of [0, 1_000, 2_000, 3_000]) {
    const outcome = await setup.runtime.observeMessage("g1", message({ actorId: "owner-1", at: T0 + offset }));
    assert.deepEqual(outcome, { kind: "ignored" });
  }
  assert.deepEqual(setup.locked, []);
  assert.equal(setup.model.records.length, 0);
});

test("toate canalele create de atacator inainte de pragul raidului sunt inregistrate pentru eliminare", async () => {
  const setup = harness();
  for (const resourceId of ["c1", "c2", "c3"]) {
    await setup.runtime.observeStructureChange("g1", resourceId, { id: "mod-1", bot: false }, { surface: "channel", action: "create" });
  }

  const incident = await setup.incidents.active("g1");
  assert.deepEqual(incident?.raidCreatedChannelIds, ["c1", "c2", "c3"],
    "primele canale, create inainte sa se atinga pragul, ramaneau pe server dupa restaurare");
});

test("canalul creat de altcineva in aceeasi fereastra nu ajunge pe lista de eliminare", async () => {
  const setup = harness();
  await setup.runtime.observeStructureChange("g1", "legitim", { id: "admin-2", bot: false }, { surface: "channel", action: "create" });
  for (const resourceId of ["c1", "c2", "c3"]) {
    await setup.runtime.observeStructureChange("g1", resourceId, { id: "mod-1", bot: false }, { surface: "channel", action: "create" });
  }

  assert.deepEqual((await setup.incidents.active("g1"))?.raidCreatedChannelIds, ["c1", "c2", "c3"]);
});

test("verificarea periodica reimprospateaza starea de referinta doar cu anti-raid pornit si fara incident", async () => {
  const releases = (setup: ReturnType<typeof harness>) => setup.baselineCalls.filter(entry => entry === "release").length;
  const quiet = harness({ guildIds: ["g1"] });
  await quiet.runtime.sweep();
  quiet.advance(5 * 60_000);
  await quiet.runtime.sweep();
  assert.equal(releases(quiet), 1);

  const stopped = harness({ guildIds: ["g1"], enabled: false });
  await stopped.runtime.sweep();
  stopped.advance(5 * 60_000);
  await stopped.runtime.sweep();
  assert.equal(releases(stopped), 0);

  const attacked = harness({ guildIds: ["g1"] });
  await attacked.runtime.sweep();
  attacked.advance(5 * 60_000);
  for (const offset of [0, 1_000, 2_000]) await attacked.runtime.observeMessage("g1", message({ at: attacked.clockAt() + offset }));
  await attacked.runtime.sweep();
  assert.equal(releases(attacked), 0, "in timpul raidului starea de referinta ramane cea dinainte");
});

test("canalele create in acelasi timp de un participant ajung toate pe lista de eliminare", async () => {
  const setup = harness();
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));
  const ids = ["c1", "c2", "c3", "c4", "c5"];
  await Promise.all(ids.map(id => setup.runtime.observeStructureChange("g1", id, { id: "u1", bot: false }, { surface: "channel", action: "create" })));
  assert.deepEqual([...(await setup.incidents.active("g1"))?.raidCreatedChannelIds ?? []].sort(), ids);
});

test("ce a creat cineva inainte sa intre in incident pe alta cale este inregistrat pentru eliminare", async () => {
  const setup = harness();
  await setup.runtime.observeStructureChange("g1", "c1", { id: "u1", bot: false }, { surface: "channel", action: "create" });
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));
  assert.deepEqual((await setup.incidents.active("g1"))?.raidCreatedChannelIds, ["c1"]);
});

test("un rol creat de un participant dupa deschiderea incidentului e inregistrat si fara prag atins", async () => {
  const setup = harness();
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));
  await setup.runtime.observeStructureChange("g1", "r9", { id: "u1", bot: false }, { surface: "role", action: "create" });

  assert.deepEqual((await setup.incidents.active("g1"))?.raidCreatedRoleIds, ["r9"]);
});

test("mute-ul anti-raid se ridica singur la expirare, nu ramane permanent", async () => {
  const setup = harness();
  const lifted: string[] = [];
  setup.guildPort.liftMute = async userId => { lifted.push(userId); return true; };
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));

  setup.advance(23 * 3_600_000);
  await setup.runtime.sweep();
  assert.deepEqual(lifted, [], "inainte de 24h mute-ul ramane");

  setup.advance(2 * 3_600_000);
  await setup.runtime.sweep();
  await setup.runtime.sweep();
  assert.deepEqual(lifted, ["u1"], "mute-ul se ridica o singura data, chiar daca incidentul e deja inchis");
});

test("un mute care nu poate fi ridicat se reincearca, iar proprietarul e anuntat o singura data pe zi", async () => {
  const setup = harness();
  let attempts = 0;
  setup.guildPort.liftMute = async () => { attempts += 1; return false; };
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));

  setup.advance(25 * 3_600_000);
  await setup.runtime.sweep();
  await setup.runtime.sweep();
  setup.advance(3_600_000 + 1_000);
  await setup.runtime.sweep();

  assert.equal(attempts, 2);
  assert.equal(setup.published.filter(entry => entry.includes("nu a putut fi ridicat complet")).length, 1);
});

test("o restaurare blocata nu alerteaza la fiecare minut", async () => {
  const setup = harness();
  setup.guildPort.restoreStructure = async () => ({ complete: false, blocked: 1 });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam", stage: "containment" }, new Date(T0));
  await setup.incidents.advance(requiredText(incident?._id), "containment", "recovery", new Date(T0));

  setup.advance(31 * 60_000);
  for (let minute = 0; minute < 10; minute += 1) {
    await setup.runtime.sweep();
    setup.advance(60_000);
  }
  assert.equal(setup.published.filter(entry => entry.includes("restaurarea nu s-a incheiat")).length, 1);
});

test("un lockdown depasit cere decizia proprietarului rar, nu la fiecare ciclu", async () => {
  const setup = harness();
  await setup.incidents.open({ guildId: "g1", triggerReason: "manual", stage: "containment" }, new Date(T0));

  setup.advance(46 * 60_000);
  for (let minute = 0; minute < 10; minute += 1) {
    await setup.runtime.sweep();
    setup.advance(60_000);
  }
  assert.equal(setup.published.filter(entry => entry.includes("lockdown-ul dureaza")).length, 1);
});

test("proprietarul poate inchide un incident ramas blocat in restaurare", async () => {
  const setup = harness();
  setup.guildPort.restoreStructure = async () => ({ complete: false, blocked: 1 });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam", stage: "containment" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "containment", "recovery", new Date(T0));

  assert.equal(await setup.incidents.requestClose(id), true);
  await setup.runtime.tick("g1");

  assert.equal((await setup.incidents.read(id))?.stage, "resolved");
  assert.match(setup.published.at(-1) ?? "", /inchis de proprietar, cu restaurarea incompleta/);
});

test("expirarea unui mute vechi nu scoate mute-ul aplicat de un incident mai nou", async () => {
  const setup = harness();
  const lifted: string[] = [];
  setup.guildPort.liftMute = async userId => { lifted.push(userId); return true; };
  const muteIn = async (hours: number) => {
    const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam", stage: "containment" }, new Date(T0));
    await setup.incidents.rememberTemporaryMute(requiredText(incident?._id), "u1", new Date(T0 + hours * 3_600_000));
    await setup.incidents.advance(requiredText(incident?._id), "containment", "resolved", new Date(T0));
  };
  await muteIn(24);
  await muteIn(47);

  setup.advance(25 * 3_600_000);
  await setup.runtime.sweep();
  assert.deepEqual(lifted, [], "al doilea mute mai are 22 de ore");

  setup.advance(23 * 3_600_000);
  await setup.runtime.sweep();
  await setup.runtime.sweep();
  assert.deepEqual(lifted, ["u1"]);
});

test("interventiile pornite simultan ruleaza pe rand si pastreaza starea initiala a canalului", async () => {
  const setup = harness();
  let sendMessages: boolean = true;
  setup.guildPort.lockChannel = async channelId => {
    const previousSendMessages = sendMessages;
    await new Promise(resolve => setImmediate(resolve));
    sendMessages = false;
    setup.locked.push(channelId);
    await new Promise(resolve => setImmediate(resolve));
    return { locked: true, previousSendMessages };
  };

  await Promise.all(Array.from({ length: 12 }, (_, index) =>
    setup.runtime.observeMessage("g1", message({ at: T0 + index * 10 }))));

  const incident = await setup.incidents.active("g1") ?? await setup.incidents.latest("g1");
  assert.deepEqual(setup.locked, ["c1"], "canalul se blocheaza o singura data");
  assert.deepEqual(incident?.lockedChannels.map(entry => entry.previousSendMessages), [true]);
  assert.equal(setup.published.filter(body => /raid confirmat/.test(body)).length, 1);
  assert.deepEqual(setup.sanctions, [{ userId: "u1", step: "mute" }]);
});

test("cu protectia reala si modul de testare pornite impreuna, raidul este oprit cu adevarat", async () => {
  const setup = harness({ enabled: true, dryRun: true });
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));

  assert.equal((await setup.incidents.active("g1"))?.dryRun, false);
  assert.deepEqual(setup.locked, ["c1"]);
  assert.deepEqual(setup.sanctions, [{ userId: "u1", step: "mute" }]);
});

test("o simulare ramasa deschisa este inlocuita de incidentul real cand protectia reala e pornita", async () => {
  const setup = harness({ enabled: true, dryRun: true });
  const simulation = await setup.incidents.open({ guildId: "g1", triggerReason: "simulare", dryRun: true }, new Date(T0));
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));

  assert.equal((await setup.incidents.read(requiredText(simulation?._id)))?.stage, "resolved");
  assert.equal((await setup.incidents.active("g1"))?.dryRun, false);
  assert.deepEqual(setup.sanctions, [{ userId: "u1", step: "mute" }]);
});

test("simularea raporteaza in canalul de alerte ce ar fi blocat si pe cine ar fi sanctionat, fara repetari", async () => {
  const setup = harness({ enabled: false, dryRun: true });
  for (const offset of [0, 1_000, 2_000, 3_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));
  await setup.runtime.sweep();

  assert.equal(setup.published.length, 1);
  assert.match(itemAt(setup.published, 0), /simulare/);
  assert.match(itemAt(setup.published, 0), /ar bloca <#c1>/);
  assert.match(itemAt(setup.published, 0), /ar sanctiona <@u1>/);
  assert.deepEqual(setup.locked, []);
  assert.deepEqual(setup.sanctions, []);
});

test("un al doilea val in timpul restaurarii blocheaza din nou canalele si sanctioneaza atacatorii noi", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam", stage: "containment" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.lockChannel(id, "c1", true, new Date(T0));
  await setup.incidents.markChannelRestored(id, "c1", new Date(T0));
  await setup.incidents.advance(id, "containment", "recovery", new Date(T0));

  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ actorId: "u2", at: T0 + offset }));

  const after = await setup.incidents.read(id);
  assert.deepEqual(setup.locked, ["c1"]);
  assert.equal(after?.lockedChannels.length, 1);
  assert.equal(after?.lockedChannels[0]?.restoredAt, null, "canalul blocat din nou trebuie deblocat la final");
  assert.deepEqual(setup.sanctions, [{ userId: "u2", step: "mute" }]);
});

test("un raid confirmat manual fara niciun participant se inchide singur dupa perioada de siguranta", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "manual", manual: true, stage: "confirmed" }, new Date(T0));
  await setup.runtime.sweep();
  assert.equal((await setup.incidents.active("g1"))?.stage, "containment");

  for (let cycle = 0; cycle < 3; cycle += 1) {
    setup.advance(31 * 60_000);
    await setup.runtime.sweep();
  }
  assert.equal((await setup.incidents.read(requiredText(incident?._id)))?.stage, "resolved");
});

test("mesajele obisnuite nu recitesc incidentul activ la fiecare mesaj, dar un raid deschis intre timp este vazut", async () => {
  const setup = harness();
  let reads = 0;
  const findOne = setup.model.findOne.bind(setup.model);
  setup.model.findOne = filter => { reads += 1; return findOne(filter); };
  for (let index = 0; index < 20; index += 1) {
    await setup.runtime.observeMessage("g1", message({ actorId: `u${index}`, content: `salut ${itemAt([..."abcdefghijklmnopqrst"], index).repeat(12)}` }));
  }
  assert.equal(reads, 1);

  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "manual", stage: "confirmed" }, new Date(T0));
  setup.advance(2_000);
  assert.deepEqual(await setup.runtime.observeMessage("g1", message({ actorId: "u99", content: "buna ziua" })), { kind: "existing", incidentId: incident?._id });
});

test("un val de spam deschide incidentul si imediat dupa mesaje obisnuite", async () => {
  const setup = harness();
  await setup.runtime.observeMessage("g1", message({ actorId: "u9", content: "salut tuturor" }));
  for (const at of [T0, T0 + 1, T0 + 2]) await setup.runtime.observeMessage("g1", message({ at }));
  assert.equal((await setup.incidents.active("g1"))?.participants[0]?.userId, "u1");
});

test("un bot de incredere nu deschide incident si nu este banat, iar unul obisnuit este", async () => {
  const setup = harness({ trustedBots: ["bot-bun"] });
  const spam = async (actorId: string) => {
    for (const at of [T0, T0 + 1, T0 + 2]) await setup.runtime.observeMessage("g1", message({ actorId, bot: true, at }));
  };
  await spam("bot-bun");
  for (const resourceId of ["c1", "c2", "c3", "c4"]) {
    assert.deepEqual(await setup.runtime.observeStructureChange("g1", resourceId, { id: "bot-bun", bot: true }), { kind: "ignored" });
  }
  assert.equal(setup.model.records.length, 0);

  await spam("bot-rau");
  assert.deepEqual(setup.sanctions, [{ userId: "bot-rau", step: "ban" }]);
});

test("in timpul unui raid, botul de incredere care intra pe server sau modifica webhook-uri nu devine participant", async () => {
  const setup = harness({ trustedBots: ["bot-bun"] });
  await setup.incidents.open({ guildId: "g1", triggerReason: "manual", stage: "confirmed" }, new Date(T0));
  assert.deepEqual(await setup.runtime.observeBotJoin("g1", "bot-bun"), { kind: "ignored" });
  assert.equal(await setup.runtime.escalateActor("g1", "bot-bun", "webhook"), false);
  assert.deepEqual(setup.sanctions, []);
  assert.equal(await setup.runtime.escalateActor("g1", "bot-rau", "webhook"), true);
});

test("un bot adaugat pe lista dupa ce a inceput sa trimita mesaje nu mai este prins in incidentul altcuiva", async () => {
  const trustedBots: string[] = [];
  const setup = harness({ trustedBots });
  await setup.runtime.observeMessage("g1", message({ actorId: "bot-bun", bot: true, at: T0 }));
  await setup.runtime.observeMessage("g1", message({ actorId: "bot-bun", bot: true, at: T0 + 1 }));
  trustedBots.push("bot-bun");
  for (const at of [T0 + 2, T0 + 3, T0 + 4]) await setup.runtime.observeMessage("g1", message({ at }));
  const participants = (await setup.incidents.active("g1"))?.participants.map(entry => entry.userId);
  assert.deepEqual(participants, ["u1"]);
});

test("mesajele trimise de un bot inainte sa devina de incredere nu mai produc un raid pentru altcineva", async () => {
  const trustedBots: string[] = [];
  const setup = harness({ trustedBots });
  for (const at of [T0, T0 + 1, T0 + 2]) await setup.runtime.observeMessage("g1", message({ actorId: "bot-bun", bot: true, at }));
  assert.equal(setup.model.records.length, 1);
  setup.model.records.length = 0;
  setup.sanctions.length = 0;

  trustedBots.push("bot-bun");
  setup.advance(3_000);
  for (const at of [T0 + 3_000, T0 + 3_001]) await setup.runtime.observeMessage("g1", message({ actorId: "membru", at }));

  assert.equal(setup.model.records.length, 0);
  assert.deepEqual(setup.sanctions, []);
});

test("canalele create de un bot inainte sa devina de incredere nu se aduna la modificarea altcuiva", async () => {
  const trustedBots: string[] = [];
  const setup = harness({ trustedBots, thresholds: { structureChanges: 3 } });
  for (const resourceId of ["c1", "c2"]) await setup.runtime.observeStructureChange("g1", resourceId, { id: "bot-bun", bot: true });
  trustedBots.push("bot-bun");
  for (const resourceId of ["c3", "c4", "c5"]) await setup.runtime.observeStructureChange("g1", resourceId, { id: "mod-1", bot: false });
  assert.deepEqual(setup.sanctions, [{ userId: "mod-1", step: "mute" }]);
});

test("un raid detectat fara baza de date anunta ownerul o singura data si porneste interventia cand ea revine", async () => {
  const setup = harness();
  const save = setup.model.updateOne;
  setup.model.updateOne = async () => { throw new Error("Mongo picat"); };
  for (const offset of [0, 1_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));
  const outcome = await setup.runtime.observeMessage("g1", message({ at: T0 + 2_000 }));
  await setup.runtime.observeMessage("g1", message({ at: T0 + 3_000 }));

  assert.deepEqual(outcome, { kind: "unrecorded" });
  assert.equal(setup.published.length, 1, "alerta nu se repeta la fiecare mesaj al raidului");
  assert.match(itemAt(setup.published, 0), /baza de date nu a salvat incidentul.*<@u1>.*Intervino manual/);
  assert.deepEqual(setup.locked, []);

  setup.model.updateOne = save;
  const recovered = await setup.runtime.observeMessage("g1", message({ at: T0 + 4_000 }));
  assert.equal(recovered.kind, "opened");
  assert.deepEqual(setup.locked, ["c1"]);
});

test("verificarea periodica anti-raid scrie proprietarului in limba serverului", async () => {
  const setup = harness();
  setup.guildPort.liftMute = async () => false;
  for (const offset of [0, 1_000, 2_000]) await setup.runtime.observeMessage("g1", message({ at: T0 + offset }));
  const before = setup.published.length;
  setup.advance(25 * 3_600_000);
  setup.guildLanguages.remember("g1", "en");
  await setup.runtime.sweep();
  const sent = setup.published.slice(before).join("\n");
  assert.match(sent, /could not/i);
  assert.doesNotMatch(sent, /nu a putut/);
});

test("antiRaidRuntime: cursa concurenta la open() ataseaza actorii si resursele la incidentul existent", async () => {
  const activeIncident = {
    _id: "inc-race-1",
    guildId: "g-race",
    activeKey: "g-race",
    stage: "suspected",
    triggerReason: "flood",
    dryRun: false,
    startedAt: new Date(),
    lastActivityAt: new Date(),
    participants: [],
    raidCreatedChannelIds: [],
    raidCreatedRoleIds: []
  };
  let openAttempted = false;
  const addedParticipants: string[] = [];
  const recordedResources: string[] = [];

  const runtime = createAntiRaidRuntime({
    guildIds: () => [],
    isGuildOwner: async () => false,
    consumeStructureApproval: async () => false,
    guildLanguages: createGuildLanguages(async () => null),
    RaidIncidentModel: {
      findOne: () => {
        const lean = async () => (openAttempted ? activeIncident : null);
        return { lean, sort: () => ({ lean }) };
      },
      find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }),
      updateOne: async (_filter, update, options) => {
        if (options && recordOf(options).upsert === true) {
          openAttempted = true;
          throw Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
        }
        const doc = recordOf(update);
        const push = recordOf(doc.$push);
        if (push.raidCreatedChannelIds) recordedResources.push(requiredText(push.raidCreatedChannelIds));
        if (push.participants) addedParticipants.push("p");
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    readGuildSettings: async () => ({
      _id: "g-race",
      antiRaidEnabled: true,
      antiRaidAlertChannelId: "alert-1"
    }),
    resolveGuild: async () => null,
    logger: () => undefined
  });

  await runtime.observeStructureChange("g-race", "chan-97", { id: "raider-1", bot: false }, { surface: "channel", action: "create" });
  await runtime.observeStructureChange("g-race", "chan-98", { id: "raider-1", bot: false }, { surface: "channel", action: "create" });
  const outcome = await runtime.observeStructureChange(
    "g-race",
    "chan-99",
    { id: "raider-1", bot: false },
    { surface: "channel", action: "create" }
  );
  assert.equal(outcome.kind, "existing");
  assert.equal(requiredText(outcome.kind === "existing" ? outcome.incidentId : undefined), "inc-race-1");
  assert.deepEqual(recordedResources, ["chan-97", "chan-98", "chan-99"], "canalele create inainte de prag apartin aceluiasi atac");
  assert.ok(addedParticipants.length >= 1);
});
