import test from "node:test";
import assert from "node:assert/strict";

import { applyChannelLock } from "../../features/channel-lock/channelLockUseCase.js";
import { purgeMessages } from "../../features/moderation/purgeMessagesUseCase.js";
import { toggleProtection } from "../../features/protection-settings/toggleProtectionUseCase.js";
import { renderToggleProtectionOutcome } from "../../features/protection-settings/commands/securityCommandMessages.js";
import { renderSetChannelOutcome } from "../../features/protection-settings/commands/securityChannelMessages.js";
import { PROTECTION_SUBCOMMANDS } from "../../features/command-catalog/securitySubcommands.js";
import { SET_CHANNEL_FIELDS } from "../../features/protection-settings/securityCommandFields.js";
import { inLanguage } from "../../shared/language/botLanguage.js";
import type { ChannelLockDeps } from "../../features/channel-lock/channelLockUseCase.js";
import type { ToggleProtectionDeps } from "../../features/protection-settings/toggleProtectionUseCase.js";
import { shownReplyText } from "../shownReplyText.js";

function lockDeps(overrides: Partial<ChannelLockDeps> = {}): { deps: ChannelLockDeps; log: string[] } {
  const log: string[] = [];
  const deps: ChannelLockDeps = {
    canEditOverwrites: () => true,
    recorded: (_previous, work) => work(),
    readBotPermissions: () => ({ missing: [] }),
    canSendNotice: () => true,
    validateReason: raw => raw,
    readPreviousState: () => "allow",
    applyOverwrite: async locked => { log.push(`overwrite:${locked}`); },
    persistState: async (previous, locked) => { log.push(`persist:${previous}:${locked}`); },
    revertOverwrite: async locked => { log.push(`revert-overwrite:${locked}`); return true; },
    recordDivergence: async () => { log.push("record-divergence"); return true; },
    reportUnsavedRevert: () => false,
    forgetDivergence: async () => { log.push("forget-divergence"); },
    sendNotice: async reason => {
      log.push(`notice:${reason ?? ""}`);
      return async () => { log.push("retract-notice"); };
    },
    ...overrides
  };
  return { deps, log };
}

test("lock: ordinea verificarilor opreste inainte de a atinge Discord", async () => {
  for (const [override, expected] of [
    [{ canEditOverwrites: () => false }, "channel-not-editable"],
    [{ readBotPermissions: () => null }, "permissions-unreadable"],
    [{ readBotPermissions: () => ({ missing: ["Manage Roles"] }) }, "missing-permissions"],
    [{ canSendNotice: () => false }, "channel-cannot-receive-notice"]
  ] as Array<[Partial<ChannelLockDeps>, string]>) {
    const { deps, log } = lockDeps(override);
    const outcome = await applyChannelLock({ command: "lock-channel", rawReason: "motiv", hasAttachment: false, isLocked: false }, deps);
    assert.equal(outcome.kind, expected);
    assert.deepEqual(log, [], `${expected}: nicio permisiune Discord nu a fost atinsa`);
  }
});

test("lock: un canal deja blocat nu se reblocheaza, iar unlock pe un canal liber e refuzat", async () => {
  const locked = await applyChannelLock({ command: "lock-channel", rawReason: "m", hasAttachment: false, isLocked: true }, lockDeps().deps);
  assert.equal(locked.kind, "already-locked");
  const free = await applyChannelLock({ command: "unlock-channel", rawReason: null, hasAttachment: false, isLocked: false }, lockDeps().deps);
  assert.equal(free.kind, "not-locked");
});

test("lock: blocarea fara motiv si fara atasament e refuzata, cu atasament trece", async () => {
  const refused = await applyChannelLock({ command: "lock-channel", rawReason: null, hasAttachment: false, isLocked: false }, lockDeps().deps);
  assert.equal(refused.kind, "reason-required");
  const { deps, log } = lockDeps();
  const accepted = await applyChannelLock({ command: "lock-channel", rawReason: null, hasAttachment: true, isLocked: false }, deps);
  assert.equal(accepted.kind, "applied");
  assert.deepEqual(log, ["notice:", "overwrite:true", "persist:allow:true", "forget-divergence"], "anuntul pleaca inainte ca @everyone sa piarda dreptul de scriere, pe care il pierde si botul");
});

test("lock: un motiv invalid e raportat inainte de orice scriere", async () => {
  const { deps, log } = lockDeps({
    validateReason: () => { throw new Error("Eroare: motivul depaseste limita."); }
  });
  const outcome = await applyChannelLock({ command: "lock-channel", rawReason: "x".repeat(9999), hasAttachment: false, isLocked: false }, deps);
  assert.deepEqual(outcome, { kind: "invalid-reason", message: "Eroare: motivul depaseste limita." });
  assert.deepEqual(log, []);
});

test("lock: un raspuns pierdut de la baza de date nu lasa canalul redeschis notat ca blocat", async () => {
  const saved: string[] = [];
  const { deps, log } = lockDeps({
    persistState: async (previous, locked) => { saved.push(`${previous}:${locked}`); if (saved.length === 1) throw new Error("raspuns pierdut"); }
  });
  const outcome = await applyChannelLock({ command: "lock-channel", rawReason: "m", hasAttachment: false, isLocked: false }, deps);
  assert.equal(outcome.kind, "failed");
  assert.deepEqual(saved, ["allow:true", "allow:false"]);
  assert.ok(!log.includes("record-divergence"));
});

test("lock: reusita inchide recuperarea ramasa de la o incercare esuata", async () => {
  const { deps, log } = lockDeps();
  await applyChannelLock({ command: "lock-channel", rawReason: "m", hasAttachment: false, isLocked: false }, deps);
  assert.deepEqual(log, ["notice:m", "overwrite:true", "persist:allow:true", "forget-divergence"]);
});

test("lock: persistenta esuata cu rollback reusit propaga eroarea, nu raporteaza succes", async () => {
  const { deps, log } = lockDeps({
    persistState: async () => { throw new Error("mongo down"); }
  });
  const outcome = await applyChannelLock({ command: "lock-channel", rawReason: "m", hasAttachment: false, isLocked: false }, deps);
  assert.equal(outcome.kind, "failed", "rollback-ul reusit inseamna ca operatia a eșuat curat");
  assert.deepEqual(log, ["notice:m", "overwrite:true", "revert-overwrite:false", "record-divergence", "retract-notice"], "permisiunea Discord a fost readusa la starea deblocata, iar anuntul fals a fost sters");
});

test("lock: persistenta esuata SI rollback esuat inregistreaza divergenta", async () => {
  const { deps, log } = lockDeps({
    persistState: async () => { throw new Error("mongo down"); },
    revertOverwrite: async () => false
  });
  const outcome = await applyChannelLock({ command: "lock-channel", rawReason: "m", hasAttachment: false, isLocked: false }, deps);
  assert.deepEqual(outcome, { kind: "diverged", command: "lock-channel", previous: "allow", recoveryScheduled: true });
  assert.ok(log.includes("record-divergence"), "divergenta e inregistrata pentru recovery automat");
});

test("unlock: rollback-ul dupa persistenta esuata readuce canalul in starea blocata", async () => {
  const { deps, log } = lockDeps({
    readPreviousState: () => "allow",
    persistState: async () => { throw new Error("mongo down"); }
  });
  const outcome = await applyChannelLock({ command: "unlock-channel", rawReason: null, hasAttachment: false, isLocked: true }, deps);
  assert.equal(outcome.kind, "failed");
  assert.deepEqual(log, ["overwrite:false", "revert-overwrite:true", "record-divergence"], "deblocarea se anuleaza reblocand canalul");
});

test("lock: mesajul de blocare esuat opreste operatia inainte de a atinge permisiunile", async () => {
  const { deps, log } = lockDeps({
    sendNotice: async () => { throw new Error("no perms"); }
  });
  const outcome = await applyChannelLock({ command: "lock-channel", rawReason: "m", hasAttachment: false, isLocked: false }, deps);
  assert.equal(outcome.kind, "notice-failed");
  assert.deepEqual(log, [], "canalul ramane exact cum era");
});

test("purge: limitele si permisiunile sunt verificate inainte de stergere", async () => {
  let deleted = 0;
  const deps = {
    canBulkDelete: () => true,
    missingPermissions: () => [] as readonly string[],
    bulkDelete: async (amount: number) => { deleted = amount; return amount - 3; }
  };
  assert.equal((await purgeMessages({ amount: 0 }, deps)).kind, "invalid-amount");
  assert.equal((await purgeMessages({ amount: 101 }, deps)).kind, "invalid-amount");
  assert.equal(deleted, 0, "o cantitate invalida nu ajunge la Discord");

  assert.equal((await purgeMessages({ amount: 10 }, { ...deps, canBulkDelete: () => false })).kind, "channel-not-purgeable");
  assert.equal(
    (await purgeMessages({ amount: 10 }, { ...deps, missingPermissions: () => ["Manage Messages"] })).kind,
    "missing-permissions"
  );

  const purged = await purgeMessages({ amount: 10 }, deps);
  assert.deepEqual(purged, { kind: "purged", requested: 10, deleted: 7, skipped: 3 }, "mesajele mai vechi de 14 zile sunt raportate ca omise");
});

test("purge: o eroare Discord e raportata, nu inghitita", async () => {
  const outcome = await purgeMessages({ amount: 5 }, {
    canBulkDelete: () => true,
    missingPermissions: () => [],
    bulkDelete: async () => { throw new Error("rate limited"); }
  });
  assert.equal(outcome.kind, "purge-failed");
});

function toggleDeps(overrides: Partial<ToggleProtectionDeps> = {}): { deps: ToggleProtectionDeps; log: string[] } {
  const log: string[] = [];
  const deps: ToggleProtectionDeps = {
    readConfiguredChannel: () => "chan-1",
    readChannelPermissions: async () => ({ viewChannel: true, sendMessages: true, embedLinks: true }),
    readiness: { readinessGaps: () => [], degradedReport: () => null },
    countActiveApprovals: () => 4,
    stopAtomically: async () => { log.push("stop-atomically"); return null; },
    readStopRefusal: async () => null,
    persistEnabled: async enabled => { log.push(`persist:${enabled}`); },
    runBackfill: async () => { log.push("backfill"); return { delivered: 2, sentUnconfirmed: 0, undetermined: 0 }; },
    ...overrides
  };
  return { deps, log };
}

test("toggle: pornirea fara canal configurat nu scrie nimic", async () => {
  const { deps, log } = toggleDeps({ readConfiguredChannel: () => null });
  const outcome = await toggleProtection(
    { command: "start", subcommand: "threat-protection", hasToggleFields: true, needsReadinessCheck: false, needsAtomicStop: false, needsBackfill: false },
    deps
  );
  assert.equal(outcome.kind, "channel-not-set");
  assert.deepEqual(log, []);
});

test("toggle: pornirea cu permisiuni pierdute pe canalul configurat e refuzata", async () => {
  const { deps, log } = toggleDeps({ readChannelPermissions: async () => ({ viewChannel: true, sendMessages: true, embedLinks: false }) });
  const outcome = await toggleProtection(
    { command: "start", subcommand: "threat-protection", hasToggleFields: true, needsReadinessCheck: false, needsAtomicStop: false, needsBackfill: false },
    deps
  );
  assert.equal(outcome.kind, "channel-missing-permissions");
  assert.deepEqual(log, [], "comutatorul nu se activeaza cat timp canalul nu poate primi alerte");
});

test("toggle: oprirea protectiei bot-add anuleaza atomic aprobarile active", async () => {
  const { deps, log } = toggleDeps();
  const outcome = await toggleProtection(
    { command: "stop", subcommand: "moderation-guard", hasToggleFields: true, needsReadinessCheck: false, needsAtomicStop: true, needsBackfill: false },
    deps
  );
  assert.deepEqual(outcome, { kind: "stopped-with-cancellations", subcommand: "moderation-guard", cancelled: 4, note: null });
  assert.deepEqual(log, ["stop-atomically"], "comutatorul nu se scrie separat: oprirea e o singura operatie atomica");
});

test("toggle: daca anularea atomica esueaza, protectia ramane activa", async () => {
  const { deps, log } = toggleDeps({ stopAtomically: async () => { throw new Error("mongo down"); } });
  const outcome = await toggleProtection(
    { command: "stop", subcommand: "moderation-guard", hasToggleFields: true, needsReadinessCheck: false, needsAtomicStop: true, needsBackfill: false },
    deps
  );
  assert.equal(outcome.kind, "atomic-stop-failed");
  assert.deepEqual(log, [], "starea anterioara nu a fost modificata");
});

test("toggle: un backfill esuat readuce comutatorul pe oprit si propaga eroarea", async () => {
  const { deps, log } = toggleDeps({ runBackfill: async () => { throw new Error("discord down"); } });
  await assert.rejects(
    () => toggleProtection(
      { command: "start", subcommand: "new-account-alerts", hasToggleFields: true, needsReadinessCheck: false, needsAtomicStop: false, needsBackfill: true },
      deps
    ),
    /discord down/
  );
  assert.deepEqual(log, ["persist:true", "persist:false"], "comutatorul nu rămâne pornit dupa un backfill eșuat");
});

test("toggle: pornirea obisnuita doar scrie comutatorul", async () => {
  const { deps, log } = toggleDeps();
  const outcome = await toggleProtection(
    { command: "start", subcommand: "threat-protection", hasToggleFields: true, needsReadinessCheck: false, needsAtomicStop: false, needsBackfill: false },
    deps
  );
  assert.deepEqual(outcome, { kind: "toggled", subcommand: "threat-protection", command: "start", degraded: null });
  assert.deepEqual(log, ["persist:true"]);
});

test("toggle: cand nici oprirea dupa un backfill esuat nu se salveaza, eroarea spune ambele lucruri", async () => {
  const { deps } = toggleDeps({
    runBackfill: async () => { throw new Error("discord down"); },
    persistEnabled: async enabled => { if (!enabled) throw new Error("mongo down"); }
  });
  await assert.rejects(
    toggleProtection(
      { command: "start", subcommand: "new-account-alerts", hasToggleFields: true, needsReadinessCheck: false, needsAtomicStop: false, needsBackfill: true },
      deps
    ),
    /discord down; in plus, protectia a ramas pornita.*mongo down/
  );
});

test("confirmarea canalului spune ce ajunge acolo, nu numele intern al setarii", () => {
  for (const field of Object.values(SET_CHANNEL_FIELDS)) {
    const text = shownReplyText(renderSetChannelOutcome({ kind: "saved", field, channelId: "77" }));
    assert.ok(text.includes("<#77>"), field);
    assert.ok(!text.includes(field), `${field} e un nume intern`);
  }
});

test("o protectie fara canal numeste comanda care il seteaza", () => {
  for (const subcommand of PROTECTION_SUBCOMMANDS) {
    const text = shownReplyText(renderToggleProtectionOutcome({ kind: "channel-not-set", subcommand }));
    const named = /\/set ([a-z-]+)/.exec(text)?.[1] ?? "";
    assert.ok(Object.hasOwn(SET_CHANNEL_FIELDS, named), `${subcommand}: ${text}`);
  }
  assert.match(shownReplyText(renderToggleProtectionOutcome({ kind: "channel-not-set", subcommand: "threat-protection" })), /\/set threat-alert-channel/);
});

test("in engleza pornirea si oprirea sunt spuse ca actiuni", () => {
  const shown = (command: "start" | "stop"): string => inLanguage("en", () => shownReplyText(renderToggleProtectionOutcome({ kind: "toggled", command, subcommand: "anti-raid", degraded: null })));
  assert.match(shown("start"), /was turned on/);
  assert.match(shown("stop"), /was turned off/);
});
