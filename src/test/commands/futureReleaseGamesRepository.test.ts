import test from "node:test";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";

import { appendedLiteral, futureReleaseEntryOf } from "../pipelineLiteralTestKit.js";

import type { FutureReleaseGameEntry } from "../../features/guild-config/gameListSettingsTypes.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import {
  deleteFutureReleaseGame,
  listFutureReleaseGames,
  saveFutureReleaseGame,
  startFutureReleaseNotifications,
  stopFutureReleaseNotifications
} from "../../features/future-release/futureReleaseGamesRepository.js";
import { itemAt } from "../itemAt.js";

function captureModel() {
  const calls: Array<{ filter: Record<string, unknown>; update: Record<string, unknown> | Array<Record<string, unknown>>; options?: Record<string, unknown> | undefined }> = [];
  return {
    calls,
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown> | Array<Record<string, unknown>>, options?: Record<string, unknown>) => {
      calls.push({ filter, update, options });
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
}

function futureReleaseModel(existing: FutureReleaseGameEntry[]) {
  const calls: Array<{ update: unknown; options?: unknown }> = [];
  const pulls: Array<Record<string, unknown>> = [];
  return {
    calls,
    pulls,
    updateOne: async (_filter: Record<string, unknown>, update: Record<string, unknown>, _options?: Record<string, unknown>) => {
      pulls.push(update);
      return { matchedCount: 1, modifiedCount: 1 };
    },
    findOneAndUpdate: async (_filter: Record<string, unknown>, update: unknown, options?: Record<string, unknown>): Promise<{ futureReleaseGames?: FutureReleaseGameEntry[] } | null> => {
      calls.push({ update, options });
      const record = futureReleaseEntryOf(appendedLiteral(update, "futureReleaseGames"));
      assert.ok(record, "intrarea e trimisa ca literal, deci un nume care incepe cu $ nu devine cale de camp");
      const kept = existing.filter(game => game.gameName !== record.gameName);
      const futureReleaseGames = kept.length < 20 ? [...kept, record] : kept;
      return { futureReleaseGames };
    }
  };
}

test("saveFutureReleaseGame salveaza atomic printr-un singur findOneAndUpdate cu pipeline", async () => {
  const model = futureReleaseModel([]);
  const result = await saveFutureReleaseGame(model, "guild-1", { gameName: "silksong", releaseDate: "", preorderPrice: "", addedBy: "admin" });
  assert.equal(result.saved, true);
  assert.equal(model.calls.length, 1, "o singura operatie atomica, nu pull+push separat");
  assert.ok(Array.isArray(itemAt(model.calls, 0).update), "update-ul e un aggregation pipeline");
  assert.deepEqual(itemAt(model.calls, 0).options, { upsert: true, returnDocument: "after" });
});

test("saveFutureReleaseGame refuza al 21-lea joc nou fara sa evacueze tacut alt entry", async () => {
  const full = Array.from({ length: 20 }, (_value, index) => ({ gameName: `game-${index}`, addedBy: "admin", addedAt: new Date() }));
  const model = futureReleaseModel(full);
  const result = await saveFutureReleaseGame(model, "guild-1", { gameName: "silksong", releaseDate: "", preorderPrice: "", addedBy: "admin" });
  assert.equal(result.saved, false, "lista plina => add refuzat atomic (concurenta nu poate depasi limita)");
});

test("listFutureReleaseGames sorteaza alfabetic; deleteFutureReleaseGame normalizeaza si face $pull", async () => {
  const settings: GuildSettings = {
    _id: "guild-1",
    futureReleaseGames: [
      { gameName: "zelda", addedBy: "a", addedAt: new Date() },
      { gameName: "anno", addedBy: "a", addedAt: new Date() }
    ]
  };
  assert.deepEqual(listFutureReleaseGames(settings).map(game => game.gameName), ["anno", "zelda"]);

  const model = futureReleaseModel([]);
  const removed = await deleteFutureReleaseGame(model, "guild-1", "  Silksong  ");
  assert.equal(removed, true);
  assert.deepEqual(model.pulls[0], { $pull: { futureReleaseGames: { gameName: "silksong" } } }, "numele e normalizat inainte de $pull");
});

test("startFutureReleaseNotifications: $set subscribe/canal/activare cu upsert (scriere mutata din handler)", async () => {
  const model = captureModel();
  await startFutureReleaseNotifications(model, "guild-1", "chan-9", "act-abc");
  assert.equal(model.calls.length, 1);
  assert.deepEqual(itemAt(model.calls, 0).filter, { _id: "guild-1" });
  const { update } = itemAt(model.calls, 0);
  assert.ok(Array.isArray(update));
  const stage = itemAt(update, 0);
  assert.equal(valueAt(stage, "$set", "futureReleaseSubscribed"), true);
  assert.equal(valueAt(stage, "$set", "futureReleaseChannelId"), "chan-9");
  assert.equal(valueAt(stage, "$set", "futureReleaseInitializing"), true);
  assert.equal(valueAt(stage, "$set", "futureReleaseActivationId"), "act-abc");
  assert.ok(valueAt(stage, "$set", "futureReleaseGames"), "pornirea reseteaza baseline-ul jocurilor in aceeasi scriere atomica");
  assert.deepEqual(itemAt(model.calls, 0).options, { upsert: true, comment: "repeatable" });
});

test("stopFutureReleaseNotifications: $set unsubscribe + $unset activationId, fara upsert", async () => {
  const model = captureModel();
  await stopFutureReleaseNotifications(model, "guild-1");
  assert.equal(model.calls.length, 1);
  assert.deepEqual(itemAt(model.calls, 0).filter, { _id: "guild-1" });
  assert.deepEqual(itemAt(model.calls, 0).update, {
    $set: { futureReleaseSubscribed: false, futureReleaseChannelId: null, futureReleaseInitializing: false },
    $unset: { futureReleaseActivationId: "" }
  });
  assert.equal(itemAt(model.calls, 0).options, undefined, "stop nu foloseste upsert");
});
