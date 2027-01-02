import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import { inertRuntimeModels } from "../app/inertRuntimeModels.js";
import { silentFailures } from "../silentFailures.js";
import { createAdProtectionRepository } from "../../features/ad-protection/adProtectionRepository.js";
import { createRaidIncidentRepository } from "../../features/anti-raid/antiRaidIncidentRepository.js";
import test from "node:test";
import assert from "node:assert/strict";

import { COMMAND_OPTIONS } from "../../features/command-catalog/commandOptions.js";
import { planThresholdUpdate, THRESHOLD_OPTION_FIELDS } from "../../features/anti-raid/antiRaidThresholdOptions.js";
import { readThresholds } from "../../features/anti-raid/antiRaidThresholds.js";
import { renderThresholdOutcome } from "../../features/anti-raid/commands/antiRaidThresholdMessages.js";
import { toggleProtection } from "../../features/protection-settings/toggleProtectionUseCase.js";
import { START_STOP_TOGGLE_FIELDS } from "../../features/protection-settings/securityCommandFields.js";
import { antiRaidReadiness } from "../../features/protection-settings/protectionReadiness.js";
import { readThresholdOptions, runAntiRaidThresholdsCommand } from "../../features/anti-raid/commands/antiRaidThresholdsCommand.js";
import type { SecurityOptions } from "../../features/protection-settings/securityInteractionContracts.js";
import { moduleContext } from "../moduleContextStub.js";
import { protectionStopActions } from "../../features/protection-settings/protectionStopActions.js";
import { RAID_INTERVENTION_STAGES, decideAntiRaidStop, describeAntiRaidStopRefusal } from "../../features/anti-raid/antiRaidStopPolicy.js";
import { renderToggleProtectionOutcome } from "../../features/protection-settings/commands/securityCommandMessages.js";
import type { ToggleProtectionDeps, ToggleProtectionInput } from "../../features/protection-settings/toggleProtectionUseCase.js";
import type { SecurityInteraction } from "../../features/protection-settings/securityInteractionContracts.js";
import { shownReplyText } from "../shownReplyText.js";
import { itemAt } from "../itemAt.js";

function toggleDeps(overrides: Partial<ToggleProtectionDeps> = {}): ToggleProtectionDeps {
  return {
    readConfiguredChannel: () => "chan-1",
    readiness: { readinessGaps: () => [], degradedReport: () => null },
    readChannelPermissions: async () => ({ viewChannel: true, sendMessages: true, embedLinks: true }),
    countActiveApprovals: async () => 0,
    stopAtomically: async () => null,
    readStopRefusal: async () => null,
    persistEnabled: async () => undefined,
    runBackfill: async () => ({ delivered: 0, sentUnconfirmed: 0, undetermined: 0 }),
    ...overrides
  };
}

function stopInput(overrides: Partial<ToggleProtectionInput> = {}): ToggleProtectionInput {
  return {
    command: "stop",
    subcommand: "anti-raid",
    hasToggleFields: true,
    needsReadinessCheck: false,
    needsAtomicStop: false,
    needsBackfill: false,
    ownerOnly: true,
    ...overrides
  };
}

test("anti-raid este o protectie cu start/stop, nu un modul pornit automat (F-24)", () => {
  const toggle = START_STOP_TOGGLE_FIELDS["anti-raid"];
  assert.ok(toggle, "/start anti-raid si /stop anti-raid nu exista");
  assert.equal(toggle.enabled, "antiRaidEnabled");
  assert.equal(toggle.channel, "antiRaidAlertChannelId");
});

test("/start anti-raid refuza activarea cand botul nu poate sanctiona sau bloca canale (F-24)", () => {
  const interaction = moduleContext<SecurityInteraction>({
    guild: { members: { me: { permissions: { has: () => false }, roles: { highest: { position: 0 } } } } }
  });

  const missing = antiRaidReadiness(interaction);

  for (const permission of ["View Audit Log", "Moderate Members", "Mute Members", "Ban Members", "Manage Channels", "Manage Roles", "Manage Messages", "Read Message History"]) {
    assert.ok(missing.includes(permission), `${permission} lipseste din verificarea de pregatire`);
  }
  assert.ok(missing.some(entry => entry.includes("@everyone")), "pozitia ierarhica trebuie verificata");
});

test("/start anti-raid porneste cand botul are tot ce ii trebuie (F-24)", () => {
  const interaction = moduleContext<SecurityInteraction>({
    guild: { members: { me: { permissions: { has: () => true }, roles: { highest: { position: 7 } } } } }
  });

  assert.deepEqual(antiRaidReadiness(interaction), []);
});

test("/stop anti-raid este owner-only (F-25)", async () => {
  const persisted: boolean[] = [];

  const outcome = await toggleProtection(
    stopInput({ isOwner: false, confirmed: true }),
    toggleDeps({ persistEnabled: async enabled => { persisted.push(enabled); } })
  );

  assert.deepEqual(outcome, { kind: "owner-only", subcommand: "anti-raid" });
  assert.deepEqual(persisted, [], "un admin obisnuit nu poate dezactiva protectia");
  assert.match(shownReplyText(renderToggleProtectionOutcome(outcome)), /doar proprietarul serverului/);
});

test("/stop anti-raid cere confirm:true (F-25)", async () => {
  const persisted: boolean[] = [];

  const outcome = await toggleProtection(
    stopInput({ isOwner: true, confirmed: false }),
    toggleDeps({ persistEnabled: async enabled => { persisted.push(enabled); } })
  );

  assert.deepEqual(outcome, { kind: "confirmation-required", subcommand: "anti-raid" });
  assert.deepEqual(persisted, [], "fara confirmare protectia ramane pornita");
  assert.match(shownReplyText(renderToggleProtectionOutcome(outcome)), /confirm:true/);
});

test("ownerul cu confirmare opreste protectia (F-25)", async () => {
  const persisted: boolean[] = [];

  const outcome = await toggleProtection(
    stopInput({ isOwner: true, confirmed: true }),
    toggleDeps({ persistEnabled: async enabled => { persisted.push(enabled); } })
  );

  assert.equal(outcome.kind, "toggled");
  assert.deepEqual(persisted, [false]);
});

test("celelalte protectii nu capata din greseala poarta de owner", async () => {
  const outcome = await toggleProtection(
    stopInput({ subcommand: "threat-protection", ownerOnly: false, isOwner: false, confirmed: false }),
    toggleDeps()
  );

  assert.equal(outcome.kind, "toggled", "doar anti-raid e owner-only");
});

test("/set anti-raid-thresholds persista valorile valide si pastreaza restul (F-26)", () => {
  const plan = planThresholdUpdate({ identicalMessages: 5 }, { "mention-count": 9, "quiet-period": "1h" });

  assert.deepEqual([...plan.applied].sort(), ["mention-count", "quiet-period"]);
  assert.deepEqual(plan.rejected, []);
  assert.equal(plan.thresholds.mentionCount, 9);
  assert.equal(plan.thresholds.safetyPeriodMs, 3_600_000);
  assert.equal(plan.thresholds.identicalMessages, 5, "pragul salvat anterior si neatins ramane");
  assert.equal(plan.thresholds.inviteMessages, 3, "pragurile neatinse raman la valoarea implicita");
});

test("o valoare in afara limitelor e refuzata cu motiv, fara sa piarda valorile valide (F-26)", () => {
  const plan = planThresholdUpdate(null, { "mention-count": 9, "duplicate-message-count": 500 });

  assert.deepEqual(plan.applied, ["mention-count"]);
  assert.equal(plan.rejected.length, 1);
  assert.equal(itemAt(plan.rejected, 0).key, "duplicate-message-count");
  assert.match(itemAt(plan.rejected, 0).reason, /intre 2 si 50/);
  assert.equal(plan.thresholds.mentionCount, 9, "valoarea valida se pastreaza");

  const message = shownReplyText(renderThresholdOutcome({ kind: "applied", applied: plan.applied, rejected: plan.rejected }));
  assert.match(message, /mention-count/);
  assert.match(message, /duplicate-message-count/);
});

test("o durata scrisa gresit e refuzata, nu interpretata gresit (F-26)", () => {
  const plan = planThresholdUpdate(null, { "quiet-period": "curand" });

  assert.deepEqual(plan.applied, []);
  assert.equal(plan.rejected[0]?.key, "quiet-period");
});

test("comanda fara nicio optiune spune explicit ca nu schimba nimic (F-26)", () => {
  const plan = planThresholdUpdate(null, {});

  assert.equal(plan.provided, 0);
  assert.match(shownReplyText(renderThresholdOutcome({ kind: "nothing-provided" })), /nu ai dat niciun prag/);
});

test("cand toate pragurile date sunt refuzate, raspunsul spune de ce si nu pretinde ca a salvat ceva", () => {
  const answer = shownReplyText(renderThresholdOutcome({ kind: "applied", ...planThresholdUpdate(null, { "quiet-period": "nimic" }) }));
  assert.match(answer, /nimic nu s-a schimbat: `quiet-period`/);
  assert.doesNotMatch(answer, /au fost salvate/);
});

test("fiecare optiune expusa de comanda ajunge la un prag real (F-26)", () => {
  const durationOptions = new Set(Object.keys(THRESHOLD_OPTION_FIELDS).filter(name =>
    name.endsWith("window") || name === "quiet-period" || name === "mute-duration" || name === "timeout-duration" || name === "max-lockdown"
  ));

  for (const optionName of Object.keys(THRESHOLD_OPTION_FIELDS)) {
    const value = durationOptions.has(optionName) ? "30s" : 5;
    const plan = planThresholdUpdate(null, { [optionName]: value });
    assert.equal(plan.provided, 1, `${optionName} nu e citita`);
    assert.ok(
      plan.applied.includes(optionName) || plan.rejected.some(rejection => rejection.key === optionName),
      `${optionName} nu ajunge nici aplicata, nici refuzata cu motiv`
    );
  }

  assert.equal(
    Object.keys(readThresholds(null)).length,
    Object.keys(THRESHOLD_OPTION_FIELDS).length,
    "fiecare prag din AntiRaidThresholds are exact o optiune expusa in comanda"
  );
});

test("fiecare optiune este citita cu tipul ei declarat, altfel duratele nu pot fi schimbate (review #943)", () => {
  const integerReads: string[] = [];
  const stringReads: string[] = [];
  const options = moduleContext<SecurityOptions>({
    getSubcommand: () => "anti-raid-thresholds",
    getInteger: (name: string) => { integerReads.push(name); return name === "mention-count" ? 9 : null; },
    getString: (name: string) => { stringReads.push(name); return name === "safety-period" ? "1h" : null; },
    getChannel: () => null
  });

  const provided = readThresholdOptions({ options });

  assert.deepEqual(provided, { "mention-count": 9, "safety-period": "1h" });
  const declared = Object.entries(COMMAND_OPTIONS["set anti-raid-thresholds"]);
  assert.deepEqual(stringReads.sort(), declared.filter(([, kind]) => kind === "string?").map(([name]) => name).sort(), "fiecare durata este citita o data, ca text");
  assert.deepEqual(integerReads.sort(), declared.filter(([, kind]) => kind === "integer?").map(([name]) => name).sort(), "fiecare numar este citit o data, ca intreg");
});

test("pragurile in milisecunde sunt cerute ca durata, celelalte ca numar", () => {
  const declared: Readonly<Record<string, string>> = COMMAND_OPTIONS["set anti-raid-thresholds"];
  for (const [optionName, field] of Object.entries(THRESHOLD_OPTION_FIELDS)) {
    assert.equal(declared[optionName], field.endsWith("Ms") ? "string?" : "integer?", optionName);
  }
});

test("daca pragurile curente nu pot fi citite, nu se scrie nimic (review #943)", async () => {
  const persisted: unknown[] = [];
  const options = moduleContext<SecurityOptions>({
    getSubcommand: () => "anti-raid-thresholds",
    getInteger: (name: string) => (name === "mention-count" ? 9 : null),
    getString: () => null,
    getChannel: () => null
  });

  const message = shownReplyText(await runAntiRaidThresholdsCommand({ options }, {
    readStored: () => ({ ok: false, error: new Error("mongo down") }),
    persist: async thresholds => { persisted.push(thresholds); }
  }));

  assert.deepEqual(persisted, [], "o citire esuata ar fi rescris toate pragurile personalizate cu valorile implicite");
  assert.match(message, /nu au putut fi citite/);
});

test("numele canonice din specificatie sunt cele expuse de comanda (F-27)", () => {
  for (const canonical of ["duplicate-message-count", "server-ad-count", "coordination-window", "quiet-period"]) {
    assert.ok(Object.keys(THRESHOLD_OPTION_FIELDS).includes(canonical), `${canonical} trebuie sa fie numele canonic`);
  }
  for (const legacy of ["identical-messages", "invite-messages", "coordinated-window", "safety-period"]) {
    assert.ok(!Object.keys(THRESHOLD_OPTION_FIELDS).includes(legacy), `${legacy} nu mai e nume canonic, ci alias`);
  }
});

test("numele vechi raman acceptate ca alias, ca instalarile existente sa nu se rupa (F-27)", () => {
  const plan = planThresholdUpdate(null, { "identical-messages": 7, "safety-period": "45m" });

  assert.deepEqual([...plan.applied].sort(), ["duplicate-message-count", "quiet-period"],
    "aliasul se aplica, dar raportul foloseste numele canonic");
  assert.equal(plan.thresholds.identicalMessages, 7);
  assert.equal(plan.thresholds.safetyPeriodMs, 45 * 60_000);
});

test("cand se dau si numele canonic si aliasul, castiga cel canonic (F-27)", () => {
  const plan = planThresholdUpdate(null, { "duplicate-message-count": 9, "identical-messages": 4 });

  assert.equal(plan.thresholds.identicalMessages, 9);
  assert.deepEqual(plan.applied, ["duplicate-message-count"]);
});

test("/stop anti-raid refuza cand nu exista niciun incident (F-25)", async () => {
  const persisted: boolean[] = [];
  const outcome = await toggleProtection(
    stopInput({ command: "stop", subcommand: "anti-raid", ownerOnly: true, isOwner: true, confirmed: true, needsActiveIncident: true }),
    toggleDeps({
      readStopRefusal: async () => describeAntiRaidStopRefusal(decideAntiRaidStop(null)),
      persistEnabled: async enabled => { persisted.push(enabled); }
    })
  );

  assert.equal(outcome.kind, "stop-refused");
  assert.deepEqual(persisted, [], "protectia nu are voie sa fie dezactivata cand refuzul se aplica");
  assert.match(shownReplyText(renderToggleProtectionOutcome(outcome)), /nu exista niciun incident activ/);
});

test("/stop anti-raid refuza cand incidentul e doar suspectat (F-25)", async () => {
  const outcome = await toggleProtection(
    stopInput({ command: "stop", subcommand: "anti-raid", ownerOnly: true, isOwner: true, confirmed: true, needsActiveIncident: true }),
    toggleDeps({
      readStopRefusal: async () => describeAntiRaidStopRefusal(decideAntiRaidStop({ _id: "raid-1", stage: "suspected" }))
    })
  );

  assert.equal(outcome.kind, "stop-refused");
  assert.match(shownReplyText(renderToggleProtectionOutcome(outcome)), /etapa \*\*suspectat\*\*/);
});

test("/stop anti-raid trece cand incidentul e intr-o etapa de interventie (F-25)", async () => {
  for (const stage of RAID_INTERVENTION_STAGES) {
    const persisted: boolean[] = [];
    const outcome = await toggleProtection(
      stopInput({ command: "stop", subcommand: "anti-raid", ownerOnly: true, isOwner: true, confirmed: true, needsActiveIncident: true }),
      toggleDeps({
        readStopRefusal: async () => describeAntiRaidStopRefusal(decideAntiRaidStop({ _id: "raid-1", stage })),
        persistEnabled: async enabled => { persisted.push(enabled); }
      })
    );

    assert.equal(outcome.kind, "toggled", `etapa ${stage} trebuie sa permita oprirea`);
    assert.deepEqual(persisted, [false]);
  }
});

test("un incident deja rezolvat nu mai justifica oprirea (F-25)", () => {
  assert.equal(decideAntiRaidStop({ _id: "raid-1", stage: "resolved" }).kind, "stage-too-early");
});

test("confirmarea ramane obligatorie inaintea verificarii incidentului (F-25)", async () => {
  let consulted = false;
  const outcome = await toggleProtection(
    stopInput({ command: "stop", subcommand: "anti-raid", ownerOnly: true, isOwner: true, confirmed: false, needsActiveIncident: true }),
    toggleDeps({ readStopRefusal: async () => { consulted = true; return null; } })
  );

  assert.equal(outcome.kind, "confirmation-required");
  assert.equal(consulted, false, "fara confirmare nu se citeste degeaba starea incidentului");
});

test("celelalte protectii nu cer un incident anti-raid ca sa se opreasca (F-25)", async () => {
  const outcome = await toggleProtection(
    stopInput({ command: "stop", subcommand: "new-account-alerts", ownerOnly: false, needsActiveIncident: false }),
    toggleDeps({ readStopRefusal: async () => "nu ar trebui consultat" })
  );

  assert.equal(outcome.kind, "toggled");
});

test("cablarea reala citeste incidentul activ al serverului, nu o stare presupusa (F-25)", async () => {
  const queried: string[] = [];
  const actions = protectionStopActions("anti-raid", "g1", {
    guardRequests: createPermissionRequestRepository(inertRuntimeModels().PermissionRequestModel, silentFailures),
    adRequests: createAdProtectionRepository(inertRuntimeModels().AdRequestModel, inertRuntimeModels().AdAttemptModel),
    raidIncidents: moduleContext<Parameters<typeof protectionStopActions>[2]["raidIncidents"]>({
      active: async (guildId: string) => {
        queried.push(guildId);
        return { _id: "raid-7", stage: "containment" };
      }
    }),
    disableProtection: async () => undefined
  });

  assert.equal(actions.needsActiveIncident, true, "doar anti-raid cere incident activ");
  assert.equal(await actions.readStopRefusal(), null, "un incident in containment permite oprirea");
  assert.deepEqual(queried, ["g1"], "verificarea se face pe serverul comenzii");
});

test("cand incidentele nu pot fi citite, oprirea anti-raid esueaza in loc sa presupuna ca e liber (F-25)", async () => {
  const actions = protectionStopActions("anti-raid", "g1", { guardRequests: createPermissionRequestRepository(inertRuntimeModels().PermissionRequestModel, silentFailures), adRequests: createAdProtectionRepository(inertRuntimeModels().AdRequestModel, inertRuntimeModels().AdAttemptModel), raidIncidents: createRaidIncidentRepository({ ...inertRuntimeModels().RaidIncidentModel, findOne: () => { throw new Error("mongo cazut"); } }), disableProtection: async () => undefined });

  await assert.rejects(actions.readStopRefusal(), /mongo cazut/, "o baza de date inaccesibila nu e o dovada ca nu exista raid");
});

test("subcomenzile care nu sunt anti-raid nu consulta deloc incidentele (F-25)", async () => {
  for (const sub of ["moderation-guard", "ad-protection", "anti-raid-dry-run", "new-account-alerts"] as const) {
    const actions = protectionStopActions(sub, "g1", { guardRequests: createPermissionRequestRepository(inertRuntimeModels().PermissionRequestModel, silentFailures), adRequests: createAdProtectionRepository(inertRuntimeModels().AdRequestModel, inertRuntimeModels().AdAttemptModel), raidIncidents: createRaidIncidentRepository(inertRuntimeModels().RaidIncidentModel), disableProtection: async () => undefined });
    assert.equal(actions.needsActiveIncident, false, `${sub} nu depinde de un incident anti-raid`);
    assert.equal(await actions.readStopRefusal(), null);
  }
});
