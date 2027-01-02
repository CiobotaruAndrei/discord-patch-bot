import { requiredText } from "../requiredValues.js";
import { silentFailures } from "../silentFailures.js";
import test from "node:test";
import assert from "node:assert/strict";

import { createRaidIntervention } from "../../features/anti-raid/antiRaidIntervention.js";
import { createRaidIncidentRepository } from "../../features/anti-raid/antiRaidIncidentRepository.js";
import { DEFAULT_ANTI_RAID_THRESHOLDS } from "../../features/anti-raid/antiRaidThresholds.js";
import { raidIncidentStore } from "./raidIncidentStore.js";

import type { PurgeOutcome, RaidGuildPort, SanctionOutcome } from "../../features/anti-raid/antiRaidIntervention.js";
import type { SanctionStep } from "../../features/anti-raid/antiRaidIncidentTypes.js";
import { itemAt } from "../itemAt.js";

const T0 = Date.parse("2026-08-01T12:00:00.000Z");

function harness(options: {
  sanction?: (userId: string, step: SanctionStep) => SanctionOutcome;
  lockOk?: boolean;
  unlockOk?: boolean;
  failingUnlocks?: readonly string[];
  thresholds?: Partial<typeof DEFAULT_ANTI_RAID_THRESHOLDS>;
  clock?: () => number;
  purge?: () => PurgeOutcome;
  unlockError?: () => Error | null;
} = {}) {
  const model = raidIncidentStore();
  const incidents = createRaidIncidentRepository(model);
  const locked: string[] = [];
  const unlocked: string[] = [];
  const sanctions: Array<{ userId: string; step: SanctionStep; durationMs: number }> = [];
  const published: string[] = [];
  const ownerAlerts: string[] = [];
  const purged: Array<{ channelIds: string[]; userIds: string[] }> = [];

  const guild: RaidGuildPort = {
    id: "g1",
    lockChannel: async channelId => {
      if (options.lockOk === false) return { locked: false, previousSendMessages: null };
      locked.push(channelId);
      return { locked: true, previousSendMessages: true };
    },
    unlockChannel: async channelId => {
      const refused = options.unlockError?.();
      if (refused) throw refused;
      if (options.unlockOk === false || options.failingUnlocks?.includes(channelId)) return false;
      unlocked.push(channelId);
      return true;
    },
    applySanction: async (userId, step, durationMs) => {
      sanctions.push({ userId, step, durationMs });
      return options.sanction?.(userId, step) ?? { applied: true, retryable: false, error: null };
    },
    purgeMessages: async (channelIds, userIds) => {
      purged.push({ channelIds: [...channelIds], userIds: [...userIds] });
      return options.purge?.() ?? { deleted: userIds.length * 5, unreachable: 0 };
    },
    publish: async body => { published.push(body); return undefined; },
    alertOwner: async body => { ownerAlerts.push(body); return undefined; }
  };

  const intervention = createRaidIntervention({ failures: silentFailures,
    RaidIncidentModel: model,
    thresholds: async () => ({ ...DEFAULT_ANTI_RAID_THRESHOLDS, ...options.thresholds }),
    now: options.clock ?? (() => T0),
    wait: async () => undefined,
    retryDelayMs: 0
  });

  return { model, incidents, intervention, guild, locked, unlocked, sanctions, published, ownerAlerts, purged };
}

test("fara incident activ nu se face nimic", async () => {
  const setup = harness();
  const steps = await setup.intervention.advanceIncident(setup.guild, ["c1"]);

  assert.deepEqual(steps, [{ kind: "no-incident" }]);
  assert.equal(setup.locked.length, 0);
});

test("un incident suspectat e confirmat, anuntat si trece la lockdown", async () => {
  const setup = harness();
  await setup.incidents.open({ guildId: "g1", triggerReason: "mesaje identice" }, new Date(T0));

  const steps = await setup.intervention.advanceIncident(setup.guild, ["c1", "c2"]);

  assert.match(itemAt(setup.published, 0), /raid confirmat/);
  assert.match(itemAt(setup.published, 0), /mesaje identice/);
  assert.deepEqual(setup.locked, ["c1", "c2"]);
  assert.equal(steps.some(step => step.kind === "locked"), true);
  assert.equal((await setup.incidents.active("g1"))?.stage, "containment");
});

test("un canal deja blocat nu se blocheaza a doua oara", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  await setup.incidents.advance(requiredText(incident?._id), "suspected", "containment", new Date(T0));
  await setup.incidents.lockChannel(requiredText(incident?._id), "c1", true, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, ["c1", "c2"]);

  assert.deepEqual(setup.locked, ["c2"], "starea de dinainte de lockdown nu are voie sa fie rescrisa");
});

test("un lockdown esuat e notat ca eroare, fara sa opreasca restul canalelor", async () => {
  const setup = harness({ lockOk: false });
  await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, ["c1"]);

  const stored = await setup.incidents.active("g1");
  assert.equal(stored?.lockedChannels.length, 0);
  assert.match(stored?.errors[0] ?? "", /Lockdown esuat pentru canalul c1/);
});

test("participantii umani primesc mute cu durata configurata, in ordinea confirmarii", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));
  await setup.incidents.addParticipant(id, "u2", false, new Date(T0 + 1));

  await setup.intervention.advanceIncident(setup.guild, []);

  assert.deepEqual(setup.sanctions.map(entry => entry.userId), ["u1", "u2"]);
  assert.deepEqual(setup.sanctions.map(entry => entry.step), ["mute", "mute"]);
  assert.equal(itemAt(setup.sanctions, 0).durationMs, DEFAULT_ANTI_RAID_THRESHOLDS.muteDurationMs);
});

test("un bot participant primeste direct ban, fara mute sau timeout", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "boti" }, new Date(T0));
  await setup.incidents.addParticipant(requiredText(incident?._id), "bot-1", true, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, []);

  assert.deepEqual(setup.sanctions.map(entry => entry.step), ["ban"]);
});

test("un mute reusit opreste escaladarea, deci nu se aplica si ban", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, []);
  await setup.intervention.advanceIncident(setup.guild, []);

  assert.deepEqual(setup.sanctions.map(entry => entry.step), ["mute"], "al doilea ciclu nu mai atinge un participant oprit");
  assert.equal((await setup.incidents.read(id))?.participants[0]?.state, "stopped");
});

test("o eroare temporara e reincercata inainte sa se treaca la treapta urmatoare", async () => {
  let attempts = 0;
  const setup = harness({
    sanction: (_userId, step) => {
      if (step !== "mute") return { applied: true, retryable: false, error: null };
      attempts += 1;
      return attempts < 3
        ? { applied: false, retryable: true, error: "rate limited" }
        : { applied: true, retryable: false, error: null };
    }
  });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  await setup.incidents.addParticipant(requiredText(incident?._id), "u1", false, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, []);

  assert.equal(attempts, 3, "eroarea temporara se reincearca controlat, nu se abandoneaza la prima incercare");
  assert.deepEqual(setup.sanctions.map(entry => entry.step), ["mute", "mute", "mute"]);
});

test("o eroare permanenta nu se reincearca, iar escaladarea trece la treapta urmatoare", async () => {
  const setup = harness({
    sanction: (_userId, step) => (step === "mute"
      ? { applied: false, retryable: false, error: "Missing Permissions" }
      : { applied: true, retryable: false, error: null })
  });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, []);
  await setup.intervention.advanceIncident(setup.guild, []);

  assert.deepEqual(setup.sanctions.map(entry => entry.step), ["mute", "timeout"]);
  const stored = await setup.incidents.read(id);
  assert.deepEqual(stored?.participants[0]?.failedSteps, ["mute"]);
  assert.deepEqual(stored?.participants[0].appliedSteps, ["timeout"]);
});

test("cand toate cele trei trepte esueaza, ownerul primeste alerta si lockdown-ul ramane", async () => {
  const setup = harness({ sanction: () => ({ applied: false, retryable: false, error: "ierarhie Discord" }) });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, ["c1"]);
  await setup.intervention.advanceIncident(setup.guild, ["c1"]);
  const steps = await setup.intervention.advanceIncident(setup.guild, ["c1"]);

  assert.deepEqual(setup.sanctions.map(entry => entry.step), ["mute", "timeout", "ban"]);
  assert.equal(steps.some(step => step.kind === "escalation-exhausted"), true);
  assert.match(setup.ownerAlerts.at(-1) ?? "", /nu a putut fi oprit/);
  assert.equal((await setup.incidents.read(id))?.participants[0]?.state, "failed");
  assert.equal((await setup.incidents.active("g1"))?.stage, "containment", "lockdown-ul nu se ridica singur dupa un esec");
});

test("lockdown-ul depasit cere decizia ownerului, fara sa se ridice singur", async () => {
  let clock = T0;
  const setup = harness({ clock: () => clock });
  await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  await setup.intervention.advanceIncident(setup.guild, ["c1"]);

  clock = T0 + DEFAULT_ANTI_RAID_THRESHOLDS.maxLockdownMs + 1_000;
  const steps = await setup.intervention.advanceIncident(setup.guild, ["c1"]);

  assert.equal(steps.some(step => step.kind === "lockdown-overdue"), true);
  assert.match(setup.ownerAlerts.at(-1) ?? "", /force-stop/);
  assert.equal((await setup.incidents.active("g1"))?.stage, "containment");
});

test("containment trece la cleanup doar cand toti participantii sunt opriti", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "suspected", "containment", new Date(T0));
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));
  await setup.incidents.addParticipant(id, "u2", false, new Date(T0));

  await setup.incidents.recordSanction(id, "u1", "mute", true, null, new Date(T0));
  assert.equal(await setup.intervention.markContained("g1"), false, "un participant neoprit tine incidentul in containment");

  await setup.incidents.recordSanction(id, "u2", "mute", true, null, new Date(T0));
  assert.equal(await setup.intervention.markContained("g1"), true);
  assert.equal((await setup.incidents.active("g1"))?.stage, "cleanup");
});

test("curatarea sterge mesajele participantilor opriti si trece la recovery", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "suspected", "containment", new Date(T0));
  await setup.incidents.lockChannel(id, "c1", true, new Date(T0));
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));
  await setup.incidents.recordSanction(id, "u1", "mute", true, null, new Date(T0));
  await setup.incidents.advance(id, "containment", "cleanup", new Date(T0));

  const steps = await setup.intervention.advanceIncident(setup.guild, []);

  assert.deepEqual(setup.purged, [{ channelIds: ["c1"], userIds: ["u1"] }]);
  assert.equal(steps.some(step => step.kind === "cleaned"), true);
  assert.equal((await setup.incidents.active("g1"))?.stage, "recovery");
});

test("restaurarea asteapta perioada de siguranta si nu ridica lockdown-ul mai devreme", async () => {
  let clock = T0;
  const setup = harness({ clock: () => clock });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "suspected", "recovery", new Date(T0));
  await setup.incidents.lockChannel(id, "c1", true, new Date(T0));

  clock = T0 + 10 * 60_000;
  const early = await setup.intervention.advanceIncident(setup.guild, []);

  assert.equal(itemAt(early, 0).kind, "waiting");
  assert.equal(setup.unlocked.length, 0, "lockdown-ul nu se ridica inainte de perioada de siguranta");
});

test("dupa perioada de siguranta lockdown-ul se ridica, iar sanctiunile raman", async () => {
  let clock = T0;
  const setup = harness({ clock: () => clock });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "suspected", "recovery", new Date(T0));
  await setup.incidents.lockChannel(id, "c1", true, new Date(T0));

  clock = T0 + DEFAULT_ANTI_RAID_THRESHOLDS.safetyPeriodMs + 1_000;
  const steps = await setup.intervention.advanceIncident(setup.guild, []);

  assert.deepEqual(setup.unlocked, ["c1"]);
  assert.equal(steps.some(step => step.kind === "restored"), true);
  assert.equal(await setup.incidents.active("g1"), null, "incidentul e inchis");
  assert.equal((await setup.incidents.read(id))?.restoreProgress, 100);
  assert.match(setup.published.at(-1) ?? "", /raman aplicate/);
});

test("o restaurare esuata e notata, iar incidentul nu pretinde ca s-a terminat curat", async () => {
  let clock = T0;
  const setup = harness({ clock: () => clock, unlockOk: false });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "suspected", "recovery", new Date(T0));
  await setup.incidents.lockChannel(id, "c1", true, new Date(T0));

  clock = T0 + DEFAULT_ANTI_RAID_THRESHOLDS.safetyPeriodMs + 1_000;
  await setup.intervention.advanceIncident(setup.guild, []);

  const stored = await setup.incidents.read(id);
  assert.match(stored?.errors.at(-1) ?? "", /Restaurarea canalului c1 a esuat/);
  assert.equal(stored?.lockedChannels[0]?.restoredAt, null, "canalul ramane marcat ca blocat, ca ownerul sa stie ce a ramas");
  assert.deepEqual(stored?.pendingActions, ["deblocare <#c1>"], "/anti-raid status trebuie sa arate ce a ramas de facut");
});

test("in dry-run nu se blocheaza si nu se sanctioneaza nimic, doar se raporteaza", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam", dryRun: true }, new Date(T0));
  await setup.incidents.addParticipant(requiredText(incident?._id), "u1", false, new Date(T0));

  const steps = await setup.intervention.advanceIncident(setup.guild, ["c1"]);

  assert.equal(itemAt(steps, 0).kind, "dry-run");
  assert.deepEqual(setup.locked, []);
  assert.deepEqual(setup.sanctions, []);
  assert.deepEqual(setup.published, [], "dry-run nu sperie serverul cu anunturi de raid");
  const step = itemAt(steps, 0);
  assert.equal(step.kind === "dry-run" && step.wouldSanction.length, 1);
});

test("dupa force-stop, participantii deja inscrisi nu mai urca pe treapta urmatoare, dar cei prinsi ulterior sunt sanctionati", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam", stage: "containment" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));
  await setup.incidents.recordSanction(id, "u1", "mute", false, "fara rol Muted", new Date(T0));
  assert.equal(await setup.incidents.stopByOwner(id, "containment", new Date(T0 + 1_000)), true);

  await setup.intervention.advanceIncident(setup.guild, []);
  assert.equal(setup.sanctions.length, 0, "proprietarul a incheiat interventia; timeout-ul nu mai are voie sa plece");

  await setup.incidents.addParticipant(id, "u2", false, new Date(T0 + 2_000));
  await setup.intervention.advanceIncident(setup.guild, []);
  assert.deepEqual(setup.sanctions.map(entry => entry.userId), ["u2"]);
});

test("un participant scos sau o oprire ceruta in timpul interventiei opreste sanctiunile ramase", async () => {
  const setup = harness({
    sanction: userId => {
      if (userId === "u1") pending.push(setup.incidents.removeParticipant(id, "u2", new Date(T0)));
      if (userId === "u3") pending.push(setup.incidents.stopByOwner(id, "containment", new Date(T0)));
      return { applied: true, retryable: false, error: null };
    }
  });
  const pending: Array<Promise<unknown>> = [];
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam", stage: "containment" }, new Date(T0));
  const id = requiredText(incident?._id);
  for (const userId of ["u1", "u2", "u3", "u4"]) await setup.incidents.addParticipant(id, userId, false, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, []);
  await Promise.all(pending);

  assert.deepEqual(setup.sanctions.map(entry => entry.userId), ["u1", "u3"]);
});

test("la o restaurare partiala raman in asteptare doar canalele inca blocate", async () => {
  let clock = T0;
  const setup = harness({ clock: () => clock, failingUnlocks: ["c2"] });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.advance(id, "suspected", "recovery", new Date(T0));
  await setup.incidents.lockChannel(id, "c1", true, new Date(T0));
  await setup.incidents.lockChannel(id, "c2", true, new Date(T0));

  clock = T0 + DEFAULT_ANTI_RAID_THRESHOLDS.safetyPeriodMs + 1_000;
  await setup.intervention.advanceIncident(setup.guild, []);

  assert.deepEqual(setup.unlocked, ["c1"]);
  assert.deepEqual((await setup.incidents.read(id))?.pendingActions, ["deblocare <#c2>"]);
});

test("un canal de alerte inaccesibil nu opreste blocarea si sanctiunile in timpul raidului", async () => {
  const setup = harness({ sanction: () => ({ applied: false, retryable: false, error: "ierarhie Discord" }) });
  setup.guild.publish = async () => { throw new Error("Missing Access"); };
  setup.guild.alertOwner = async () => { throw new Error("Missing Access"); };
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.addParticipant(id, "bot-1", true, new Date(T0));
  await setup.incidents.addParticipant(id, "u2", false, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, ["c1"]);

  assert.deepEqual(setup.locked, ["c1"]);
  assert.deepEqual(setup.sanctions.map(entry => entry.userId), ["bot-1", "u2"]);
  assert.match((await setup.incidents.read(id))?.errors[0] ?? "", /Anuntul in canalul de alerte a esuat: Missing Access/);
});

test("o sanctiune care nu poate fi salvata nu opreste blocarea canalului, iar mute-ul ramane programat pentru ridicare", async () => {
  const setup = harness();
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));
  const write = setup.model.updateOne.bind(setup.model);
  setup.model.updateOne = async (filter, update, options) => {
    if (JSON.stringify(update).includes("appliedSteps")) throw new Error("Mongo picat");
    return write(filter, update, options);
  };

  await setup.intervention.advanceIncident(setup.guild, ["c1"]);

  assert.deepEqual(setup.locked, ["c1"]);
  const stored = await setup.incidents.read(id);
  assert.deepEqual(stored?.temporaryMutes?.map(entry => entry.userId), ["u1"]);
  assert.match(stored?.errors[0] ?? "", /Sanctiunea pentru u1 nu a putut fi salvata/);
});

test("un canal care nu poate fi blocat este anuntat o singura data si curatat la final", async () => {
  const setup = harness({ lockOk: false });
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, ["c1"]);
  await setup.intervention.advanceIncident(setup.guild, ["c1"]);
  await setup.intervention.markContained("g1");
  await setup.intervention.advanceIncident(setup.guild, []);

  assert.equal(setup.ownerAlerts.length, 1);
  assert.match(itemAt(setup.ownerAlerts, 0), /<#c1> NU a putut fi blocat/);
  assert.deepEqual(setup.purged, [{ channelIds: ["c1"], userIds: ["u1"] }]);
});

test("o curatare esuata este anuntata, nu trece drept reusita", async () => {
  const setup = harness();
  setup.guild.purgeMessages = async () => { throw new Error("Discord 503"); };
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  await setup.incidents.advance(requiredText(incident?._id), "suspected", "cleanup", new Date(T0));

  await setup.intervention.advanceIncident(setup.guild, []);

  assert.match(setup.ownerAlerts[0] ?? "", /NU au putut fi curatate \(Discord 503\)/);
});

async function confirmedRaid(setup: ReturnType<typeof harness>): Promise<string> {
  const incident = await setup.incidents.open({ guildId: "g1", triggerReason: "spam" }, new Date(T0));
  const id = requiredText(incident?._id);
  await setup.incidents.addParticipant(id, "u1", false, new Date(T0));
  return id;
}

test("cand Discord nu raspunde, sanctiunea ramane pe aceeasi treapta si se reia la verificarea urmatoare", async () => {
  let down = true;
  const setup = harness({ sanction: () => down ? { applied: false, retryable: true, temporary: true, error: "503" } : { applied: true, retryable: false, error: null } });
  const id = await confirmedRaid(setup);

  await setup.intervention.advanceIncident(setup.guild, []);
  const waiting = await setup.incidents.read(id);
  assert.equal(waiting?.participants[0]?.state === "stopped", false);
  assert.match(waiting?.errors.join("\n") ?? "", /mute pentru u1 se reincearca/);

  down = false;
  await setup.intervention.advanceIncident(setup.guild, []);
  assert.deepEqual([new Set(setup.sanctions.map(entry => entry.step)), (await setup.incidents.read(id))?.participants[0]?.state], [new Set(["mute"]), "stopped"]);
});

test("o curatare intrerupta de Discord se reia, nu trece drept terminata", async () => {
  let interrupted = 1;
  const setup = harness({ purge: () => ({ deleted: 0, unreachable: 1, interrupted }) });
  const id = await confirmedRaid(setup);
  await setup.intervention.advanceIncident(setup.guild, ["c1"]);
  await setup.intervention.markContained("g1");
  for (let round = 0; round < 2; round += 1) await setup.intervention.advanceIncident(setup.guild, ["c1"]);
  assert.deepEqual([(await setup.incidents.read(id))?.stage, setup.purged.length], ["cleanup", 2]);

  interrupted = 0;
  await setup.intervention.advanceIncident(setup.guild, ["c1"]);
  assert.equal((await setup.incidents.read(id))?.stage, "recovery");
});

test("cat deblocarea canalelor este intrerupta de Discord, structura serverului inca nu se reface", async () => {
  let [now, restores, down] = [T0, 0, true];
  const setup = harness({ clock: () => now, unlockError: () => down ? Object.assign(new Error("Service Unavailable"), { status: 503 }) : null });
  const guild: RaidGuildPort = { ...setup.guild, restoreStructure: async () => { restores += 1; return { complete: true, blocked: 0 }; } };
  await confirmedRaid(setup);
  await setup.intervention.advanceIncident(guild, ["c1"]);
  await setup.intervention.markContained("g1");
  await setup.intervention.advanceIncident(guild, ["c1"]);
  now += DEFAULT_ANTI_RAID_THRESHOLDS.safetyPeriodMs + 1_000;

  await setup.intervention.advanceIncident(guild, ["c1"]);
  assert.deepEqual([restores, setup.unlocked], [0, []]);
  down = false;
  await setup.intervention.advanceIncident(guild, ["c1"]);
  assert.deepEqual([restores, setup.unlocked], [1, ["c1"]]);
});
