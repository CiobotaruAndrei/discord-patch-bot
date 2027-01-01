import test from "node:test";
import assert from "node:assert/strict";
import type { GuildAuditLogRecord } from "../../features/admin-records/auditLogRepository.js";

import type { WatchlistGameSuggestionEntry } from "../../features/guild-config/gameListSettingsTypes.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import {
  deleteWatchlistGameSuggestion,
  listWatchlistGameSuggestions,
  saveWatchlistGameSuggestion
} from "../../features/admin-records/watchlistGameSuggestionsRepository.js";
import { itemAt } from "../itemAt.js";

function watchlistModel(existing: WatchlistGameSuggestionEntry[], deleteMatchedCount = 1) {
  const calls: Array<{ update: unknown; options?: unknown }> = [];
  const pulls: Array<Record<string, unknown>> = [];
  const filters: Array<Record<string, unknown>> = [];
  return {
    calls,
    pulls,
    filters,
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, _options?: Record<string, unknown>) => {
      filters.push(filter);
      pulls.push(update);
      return { matchedCount: deleteMatchedCount, modifiedCount: deleteMatchedCount };
    },
    findOneAndUpdate: async (_filter: Record<string, unknown>, update: unknown, options?: Record<string, unknown>): Promise<{ watchlistGameSuggestions?: WatchlistGameSuggestionEntry[] } | null> => {
      calls.push({ update, options });
      return { watchlistGameSuggestions: existing };
    }
  };
}

test("saveWatchlistGameSuggestion salveaza atomic (pipeline) si raporteaza added pentru un joc nou", async () => {
  const model = watchlistModel([]);
  const result = await saveWatchlistGameSuggestion(model, "guild-1", { gameName: "silksong", createdBy: "u1" });
  assert.equal(result.added, true);
  assert.equal(model.calls.length, 1, "o singura operatie atomica");
  assert.ok(Array.isArray(itemAt(model.calls, 0).update), "update-ul e un aggregation pipeline (dedupe)");
  assert.deepEqual(itemAt(model.calls, 0).options, { upsert: true });
});

test("saveWatchlistGameSuggestion nu dubleaza un joc deja propus (idempotent)", async () => {
  const model = watchlistModel([{ gameName: "silksong", createdBy: "u1", createdAt: new Date() }]);
  const result = await saveWatchlistGameSuggestion(model, "guild-1", { gameName: "silksong", createdBy: "u2" });
  assert.equal(result.added, false, "jocul deja propus => added=false");
});

test("listWatchlistGameSuggestions sorteaza descrescator; deleteWatchlistGameSuggestion normalizeaza si face $pull", async () => {
  const settings: GuildSettings = {
    _id: "guild-1",
    watchlistGameSuggestions: [
      { gameName: "old", createdBy: "u1", createdAt: "2024-01-01T00:00:00.000Z" },
      { gameName: "new", createdBy: "u2", createdAt: "2025-01-01T00:00:00.000Z" }
    ]
  };
  assert.deepEqual(listWatchlistGameSuggestions(settings, 1).map(entry => entry.gameName), ["new"]);

  const model = watchlistModel([]);
  const auditDocs: GuildAuditLogRecord[] = [];
  const auditModel = {
    create: async (doc: GuildAuditLogRecord) => { auditDocs.push(doc); return doc; },
    find: () => { const chain = { sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] }; return chain; }
  };
  const removed = await deleteWatchlistGameSuggestion(model, auditModel, "guild-1", "  Silksong  ", { userId: "admin-1", action: "watchlist_game_delete", details: "silksong" });
  assert.equal(removed, true);
  assert.deepEqual(model.filters[0], { _id: "guild-1", "watchlistGameSuggestions.gameName": "silksong" }, "filtrul cere existenta propunerii, ca auditul sa nu se scrie pentru un delete inexistent");
  assert.deepEqual(itemAt(model.pulls, 0).$pull, { watchlistGameSuggestions: { gameName: "silksong" } }, "numele e normalizat (trim + lowercase) inainte de $pull");
  assert.equal(itemAt(model.pulls, 0).$push, undefined, "auditul nu mai e $push pe documentul guild");
  assert.equal(itemAt(auditDocs, 0).action, "watchlist_game_delete", "auditul server-log e un document in colectia guildAuditLogs");
});

test("deleteWatchlistGameSuggestion: propunerea inexistenta => false (matchedCount 0), fara audit scris", async () => {
  const model = watchlistModel([], 0);
  const auditDocs: GuildAuditLogRecord[] = [];
  const auditModel = {
    create: async (doc: GuildAuditLogRecord) => { auditDocs.push(doc); return doc; },
    find: () => { const chain = { sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] }; return chain; }
  };
  const removed = await deleteWatchlistGameSuggestion(model, auditModel, "guild-1", "inexistent", { userId: "admin-1", action: "watchlist_game_delete", details: "inexistent" });
  assert.equal(removed, false);
  assert.equal(model.pulls.length, 1, "o singura incercare de scriere, refuzata de filtrul de existenta");
  assert.equal(auditDocs.length, 0, "fara audit pentru un delete care nu a sters nimic");
});
