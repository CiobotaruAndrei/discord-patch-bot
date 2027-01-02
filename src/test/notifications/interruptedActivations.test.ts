import test from "node:test";
import assert from "node:assert/strict";

import { INTERRUPTED_ACTIVATION_AFTER_MS, resumeInterruptedActivations } from "../../features/notification-delivery/interruptedActivations.js";
import { SUBSCRIPTION_ACTIVATIONS } from "../../features/subscriptions/activationRecoverySpecs.js";
import { PLAYER_COUNT_ACTIVATION } from "../../features/player-count/playerCountRecoverySpecs.js";
import { buildActivationId } from "../../shared/activationId.js";
import { createGuildModel } from "../inMemoryGuildStoreTestKit.js";

import type { StoredGuild } from "../inMemoryGuildStoreTestKit.js";
import { itemAt } from "../itemAt.js";

const ACTIVATIONS = { ...SUBSCRIPTION_ACTIVATIONS, "player-count": PLAYER_COUNT_ACTIVATION };
type RecoverableActivation = keyof typeof ACTIVATIONS;

const NOW = Date.UTC(2026, 11, 28, 12);

async function recover(guild: StoredGuild, kind: RecoverableActivation, overrides: Partial<ReturnType<typeof createGuildModel>> = {}): Promise<string[]> {
  const logs: string[] = [];
  await resumeInterruptedActivations({
    forgetMeasurements: null,
    GuildModel: { ...createGuildModel(guild), ...overrides },
    logger: (level, _context, message) => { logs.push(`${level} ${message}`); },
    now: () => NOW
  }, ACTIVATIONS[kind]);
  return logs;
}

const oldId = buildActivationId(NOW - INTERRUPTED_ACTIVATION_AFTER_MS, "abcd");

test("o pornire ramasa neterminata este reluata cu linie de start noua, pentru fiecare modul", async () => {
  const cases: Array<[RecoverableActivation, StoredGuild, Record<string, unknown>]> = [
    ["updates",
      { _id: "g1", subscribed: true, updatesInitializing: true, updatesActivationId: oldId, updatesBaselinedGames: ["cs2"] },
      { subscribed: true, updatesInitializing: false, updatesBaselinedGames: [], pendingUpdates: {} }],
    ["discounts",
      { _id: "g1", discountsSubscribed: true, discountsInitializing: true, discountsActivationId: oldId, seenHashVersionDiscounts: 2 },
      { discountsSubscribed: true, discountsInitializing: false, seenHashVersionDiscounts: 0, pendingDiscounts: [] }],
    ["dlc",
      { _id: "g1", dlcSubscribed: true, dlcInitializing: true, dlcActivationId: oldId, dlcBaselinedGames: ["cs2"] },
      { dlcSubscribed: true, dlcInitializing: false, dlcBaselinedGames: [] }],
    ["player-count",
      { _id: "g1", playerCountSubscribed: false, playerCountChannelId: "c1", playerCountInitializing: true, playerCountActivationId: oldId },
      { playerCountSubscribed: true, playerCountChannelId: "c1", playerCountInitializing: false }]
  ];
  for (const [kind, guild, expected] of cases) {
    const logs = await recover(guild, kind);
    assert.deepEqual(guild, { _id: "g1", ...expected }, kind);
    assert.equal(logs.length, 1, kind);
  }
});

test("o pornire aflata in curs nu este atinsa", async () => {
  const guild: StoredGuild = { _id: "g1", subscribed: true, updatesInitializing: true, updatesActivationId: buildActivationId(NOW - 60_000, "abcd") };
  const before = structuredClone(guild);
  assert.deepEqual(await recover(guild, "updates"), []);
  assert.deepEqual(guild, before);
});

test("o pornire veche, cu identificator fara moment sau fara identificator, este reluata", async () => {
  for (const updatesActivationId of ["0123456789abcdef", null]) {
    const guild: StoredGuild = { _id: "g1", subscribed: true, updatesInitializing: true, updatesActivationId };
    assert.equal((await recover(guild, "updates")).length, 1);
    assert.equal(guild.updatesInitializing, false);
  }
});

test("o pornire noua facuta intre citire si scriere castiga", async () => {
  const guild: StoredGuild = { _id: "g1", subscribed: true, updatesInitializing: true, updatesActivationId: buildActivationId(NOW, "noua") };
  const logs = await recover(guild, "updates", {
    find: () => ({ lean: async () => [{ ...guild, updatesActivationId: oldId }] })
  });
  assert.deepEqual(logs, []);
  assert.equal(guild.updatesInitializing, true);
});

test("o baza de date care nu raspunde nu opreste verificarea periodica", async () => {
  const logs = await recover({ _id: "g1" }, "updates", { find: () => { throw new Error("mongo down"); } });
  assert.equal(logs.length, 1);
  assert.match(itemAt(logs, 0), /se reincearca la ciclul urmator/);
});
