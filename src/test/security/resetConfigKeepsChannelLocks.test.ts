import test from "node:test";
import assert from "node:assert/strict";

import { buildResetConfiguration } from "../../features/guild-config/guildConfigDefaults.js";
import { applyChannelLock, type ChannelLockDeps } from "../../features/channel-lock/channelLockUseCase.js";

function unlockDeps(): ChannelLockDeps {
  return {
    canEditOverwrites: () => true,
    recorded: (_previous, work) => work(),
    readBotPermissions: () => ({ missing: [] }),
    canSendNotice: () => true,
    validateReason: raw => raw ?? null,
    readPreviousState: () => "allow",
    applyOverwrite: async () => undefined,
    persistState: async () => undefined,
    revertOverwrite: async () => true,
    recordDivergence: async () => false,
    reportUnsavedRevert: () => false,
    forgetDivergence: async () => undefined,
    sendNotice: async () => async () => undefined
  };
}

test("reset-config nu sterge starea canalelor blocate, deci /unlock-channel le poate restaura exact", async () => {
  const reset = buildResetConfiguration("EUR");
  for (const runtimeState of ["lockedChannelIds", "lockedChannelPermissions", "moderationTimeouts", "moderationMutes"]) {
    assert.ok(!(runtimeState in reset), `${runtimeState} descrie o actiune activa pe Discord, nu o setare`);
  }
  const document: Record<string, unknown> = {
    lockedChannelIds: ["c1"],
    lockedChannelPermissions: [{ channelId: "c1", sendMessages: "allow" }],
    ...reset
  };
  const lockedIds = document.lockedChannelIds;
  const isLocked = Array.isArray(lockedIds) && lockedIds.includes("c1");
  const outcome = await applyChannelLock({ command: "unlock-channel", rawReason: null, hasAttachment: false, isLocked }, unlockDeps());
  assert.notEqual(outcome.kind, "not-locked", "dupa reset canalul ramane cunoscut ca blocat");
  assert.equal(document.currency, "EUR", "setarile propriu-zise revin totusi la valorile implicite");
});
