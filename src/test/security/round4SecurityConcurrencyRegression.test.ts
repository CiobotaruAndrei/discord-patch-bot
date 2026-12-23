import test from "node:test";
import assert from "node:assert/strict";

import { createAntiRaidRuntime } from "../../features/command-security/anti-raid/antiRaidRuntime.js";
import {
  clearAccessCodeFailures,
  isAccessCodeLocked,
  recordAccessCodeFailure
} from "../../features/command-security/admin-access/globalAccessCodeModal.js";
import { cleanupExpiredModeration } from "../../features/moderation/sanctionRepository.js";
import { routeGuildSliceWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";
import { UnroutableSliceWriteError } from "../../shared/guildSliceWritePlan.js";
import { recordOf } from "../../shared/unknownValues.js";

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
        if (push.raidCreatedChannelIds) recordedResources.push(String(push.raidCreatedChannelIds));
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
  assert.equal(outcome.kind === "existing" ? outcome.incidentId : "", "inc-race-1");
  assert.deepEqual(recordedResources, ["chan-97", "chan-98", "chan-99"], "canalele create inainte de prag apartin aceluiasi atac");
  assert.ok(addedParticipants.length >= 1);
});

test("globalAccessCodeModal: lockout-ul se aplica global per userId intre servere diferite", async () => {
  const userId = `u-lock-${Date.now()}`;
  const interactionGuildA = { guild: { id: "g-a" }, user: { id: userId }, commandName: "config" };
  const interactionGuildB = { guild: { id: "g-b" }, user: { id: userId }, commandName: "config" };
  const target = {
    logger: () => undefined,
    getGuildSettings: async () => null,
    adminAlert: async () => undefined
  };
  try {
    for (let i = 0; i < 5; i++) {
      await recordAccessCodeFailure(target, i % 2 === 0 ? interactionGuildA : interactionGuildB);
    }
    assert.equal(isAccessCodeLocked(interactionGuildA), true);
    assert.equal(isAccessCodeLocked(interactionGuildB), true);
  } finally {
    clearAccessCodeFailures(interactionGuildA);
  }
});

test("cleanupExpiredModeration filtreaza cu _id.$in ca post-updateMany sa invalideze cache-ul guild", async () => {
  const updates: Array<Record<string, unknown>> = [];
  await cleanupExpiredModeration({
    find: () => ({ lean: async () => [{ _id: "g1" }, { _id: "g2" }] }),
    findOne: async () => null,
    findOneAndUpdate: async () => null,
    updateOne: async () => ({ matchedCount: 0, modifiedCount: 0 }),
    updateMany: async filter => {
      updates.push(filter);
      return { matchedCount: 2, modifiedCount: 2 };
    }
  }, new Date("2026-07-01T00:00:00Z"));
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0]?._id, { $in: ["g1", "g2"] });
});

test("sliceRoutedGuildModel.findOne arunca UnroutableSliceWriteError pe filtre cross-slice", () => {
  const stub = {
    findOne: async () => null,
    findOneAndUpdate: async () => null,
    updateOne: async () => ({ matchedCount: 0, modifiedCount: 0 })
  };
  const routed = routeGuildSliceWrites(
    stub,
    [{ domain: "security", fields: ["threatProtectionEnabled"], model: stub }],
    {}
  );
  assert.throws(
    () => routed.findOne({ threatProtectionEnabled: true, subscribed: true }),
    UnroutableSliceWriteError
  );
});
