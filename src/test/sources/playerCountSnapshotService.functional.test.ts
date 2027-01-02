import { inertModel } from "../app/inertRuntimeModels.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createGuildModel } from "../inMemoryGuildStoreTestKit.js";
import { createPlayerCountWatchCollection } from "../playerCountWatchTestKit.js";
import type { StoredGuild } from "../inMemoryGuildStoreTestKit.js";
import { isRecord, recordOf, textOf } from "../../shared/unknownValues.js";

import attachPlayerCountSnapshots from "../../features/player-count/playerCountSnapshotService.js";
import type { PlayerCountWatchRecord } from "../../features/player-count/playerCountWatchRepository.js";
import { itemAt } from "../itemAt.js";
import { requiredNumber, requiredText } from "../requiredValues.js";

function watchModelStub(records: PlayerCountWatchRecord[] = []) {
  return {
    find: () => ({ lean: async () => records }),
    updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    deleteMany: async () => ({ deletedCount: 0 })
  };
}


type UpsertCall = { filter: Record<string, unknown>; update: Record<string, unknown>; options?: Record<string, unknown> | undefined };
type LeanDoc = { _id: string; gameKey?: string; playerCount?: number; fetchedAt?: Date | string };

function makeModel(docs: LeanDoc[] = []) {
  const upserts: UpsertCall[] = [];
  const findFilters: Array<Record<string, unknown>> = [];
  return {
    model: {
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) => {
        upserts.push({ filter, update, options });
        return {};
      },
      find: (filter: Record<string, unknown>) => {
        findFilters.push(filter);
        return { lean: async () => docs };
      }
    },
    upserts,
    findFilters
  };
}

test("refreshPlayerCountSnapshots: salveaza doar rezultatele valide, continua la esec per joc si sare jocurile fara appId", async () => {
  const { model, upserts } = makeModel();
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    PlayerCountHistoryModel: inertModel,
    PlayerCountRecordModel: { ...inertModel, findById: () => ({ lean: async () => null }) },
    GuildModel: inertModel,
    adminAlert: async () => undefined,
    PlayerCountWatchModel: watchModelStub(),
    PlayerCountSnapshotModel: model,
    fetchSteamCurrentPlayers: async (appId: string | number) => {
      const id = String(appId);
      if (id === "30") throw new Error("Steam 500");
      if (id === "20") return { appId: id, playerCount: 0, success: false };
      return { appId: id, playerCount: 1234, success: true };
    },
    logger: () => undefined
  });

  const result = await service.refreshPlayerCountSnapshots([
    { key: "cs2", name: "Counter-Strike 2", appId: "10" },
    { key: "fara-date", name: "Fara Date", appId: "20" },
    { key: "picat", name: "Picat", appId: "30" },
    { key: "fara-appid", name: "Fara AppId" }
  ]);

  assert.equal(result.refreshed, 1, "doar jocul cu raspuns valid e salvat");
  assert.equal(result.failed, 2, "esecul HTTP si raspunsul invalid sunt numarate, nu ignorate");
  assert.equal(upserts.length, 1);
  assert.deepEqual(itemAt(upserts, 0).filter, { _id: "10" });
  const set = recordOf(itemAt(upserts, 0).update.$set);
  assert.equal(set.gameKey, "cs2");
  assert.equal(set.playerCount, 1234);
  assert.ok(set.fetchedAt instanceof Date);
  assert.deepEqual(itemAt(upserts, 0).options, { upsert: true });
});

test("refreshPlayerCountSnapshots: shouldAbort opreste refresh-ul fara scrieri", async () => {
  const { model, upserts } = makeModel();
  let fetches = 0;
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    PlayerCountHistoryModel: inertModel,
    PlayerCountRecordModel: { ...inertModel, findById: () => ({ lean: async () => null }) },
    GuildModel: inertModel,
    adminAlert: async () => undefined,
    PlayerCountWatchModel: watchModelStub(),
    PlayerCountSnapshotModel: model,
    fetchSteamCurrentPlayers: async (appId: string | number) => {
      fetches += 1;
      return { appId: String(appId), playerCount: 1, success: true };
    },
    logger: () => undefined
  });

  const result = await service.refreshPlayerCountSnapshots(
    [{ key: "cs2", name: "CS2", appId: "10" }, { key: "portal", name: "Portal", appId: "20" }],
    () => true
  );

  assert.equal(result.refreshed, 0);
  assert.equal(fetches, 0, "abort inainte de orice fetch");
  assert.equal(upserts.length, 0);
});

test("readPlayerCountSnapshots: intoarce map-ul pe appId si ignora documentele corupte", async () => {
  const now = new Date();
  const { model, findFilters } = makeModel([
    { _id: "10", gameKey: "cs2", playerCount: 55.9, fetchedAt: now.toISOString() },
    { _id: "20", gameKey: "corupt", playerCount: Number.NaN, fetchedAt: now },
    { _id: "30", gameKey: "fara-data", playerCount: 7 }
  ]);
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    PlayerCountHistoryModel: inertModel,
    PlayerCountRecordModel: { ...inertModel, findById: () => ({ lean: async () => null }) },
    GuildModel: inertModel,
    adminAlert: async () => undefined,
    PlayerCountWatchModel: watchModelStub(),
    PlayerCountSnapshotModel: model,
    fetchSteamCurrentPlayers: async () => { throw new Error("nu trebuie apelat la read"); },
    logger: () => undefined
  });

  const snapshots = await service.readPlayerCountSnapshots(["10", "20", "30"]);

  assert.deepEqual(findFilters[0], { _id: { $in: ["10", "20", "30"] } });
  assert.equal(snapshots.size, 1, "documentele fara playerCount numeric sau fara fetchedAt sunt ignorate");
  const snapshot = snapshots.get("10");
  assert.equal(snapshot?.gameKey, "cs2");
  assert.equal(snapshot?.playerCount, 55, "playerCount e intreg (floor)");
  assert.equal(snapshot?.fetchedAt.getTime(), new Date(now.toISOString()).getTime());
});

test("readPlayerCountSnapshots: lista goala nu atinge baza de date", async () => {
  const { model, findFilters } = makeModel();
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    PlayerCountHistoryModel: inertModel,
    PlayerCountRecordModel: { ...inertModel, findById: () => ({ lean: async () => null }) },
    GuildModel: inertModel,
    adminAlert: async () => undefined,
    PlayerCountWatchModel: watchModelStub(),
    PlayerCountSnapshotModel: model,
    fetchSteamCurrentPlayers: async () => { throw new Error("nu trebuie apelat"); },
    logger: () => undefined
  });

  const snapshots = await service.readPlayerCountSnapshots([]);

  assert.equal(snapshots.size, 0);
  assert.equal(findFilters.length, 0, "fara appId-uri nu se face query");
});

test("refreshPlayerCountSnapshots salveaza istoricul si anunta automat un record nou", async () => {
  const { model } = makeModel();
  const history: Array<Record<string, unknown>> = [];
  const recordWrites: Array<Record<string, unknown>> = [];
  const sends: unknown[] = [];
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    adminAlert: async () => undefined,
    PlayerCountWatchModel: watchModelStub(),
    PlayerCountSnapshotModel: model,
    PlayerCountHistoryModel: {
      create: async doc => { history.push(doc); return doc; },
      find: () => ({ sort: () => ({ lean: async () => [], limit: () => ({ lean: async () => [] }) }) })
    },
    PlayerCountRecordModel: {
      findById: () => ({ lean: async () => ({ _id: "10", gameKey: "cs2", playerCount: 100, reachedAt: new Date("2026-01-01") }) }),
      find: () => ({ lean: async () => [] }),
      updateOne: async (_filter, update) => { recordWrites.push(update); return {}; }
    },
    GuildModel: {
      find: () => ({ lean: async () => [{ _id: "guild-1", playerCountChannelId: "channel-1" }] })
    },
    fetchSteamCurrentPlayers: async appId => ({ appId: String(appId), playerCount: 125, success: true }),
    logger: () => undefined
  });
  const result = await service.refreshPlayerCountSnapshots(
    [{ key: "cs2", name: "Counter-Strike 2", appId: "10" }],
    null,
    { channels: { fetch: async (id: string) => ({ id, send: async (payload: unknown) => { sends.push(payload); return payload; } }) } }
  );
  assert.deepEqual(result, { refreshed: 1, failed: 0, milestones: 1 });
  assert.equal(history.length, 1);
  assert.equal(itemAt(history, 0).playerCount, 125);
  assert.equal(recordWrites.length, 1);
  assert.equal(sends.length, 1);
  assert.match(JSON.stringify(sends[0]), /Record nou de jucatori/);
});

test("notificarile player-count folosesc watchlist-ul, baseline persistent, cooldown si revendicare atomica", async () => {
  type WatchState = {
    gameKey: string;
    appId: string;
    playerCount: number;
    fetchedAt: Date;
    lastNotifiedAt?: Date;
    lastDirection?: "up" | "down";
  };
  const state: WatchState[] = [];
  const sends: unknown[] = [];
  let current = 1000;
  const watchModel = {
    deleteMany: async () => ({ deletedCount: 0 }),
    find: (filter: Record<string, unknown>) => ({
      lean: async () => state
        .filter(entry => entry.gameKey === filter.gameKey)
        .map(entry => ({ ...entry, guildId: "guild-1" }))
    }),
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const gameKey = requiredText(filter.gameKey);
      if (update.$setOnInsert) {
        const insertedFields = recordOf(update.$setOnInsert);
        const fetchedAt = insertedFields.fetchedAt;
        if (!(fetchedAt instanceof Date)) throw new Error("$setOnInsert fara fetchedAt");
        const inserted: WatchState = { gameKey: textOf(insertedFields.gameKey), appId: textOf(insertedFields.appId), playerCount: requiredNumber(insertedFields.playerCount), fetchedAt };
        if (state.some(entry => entry.gameKey === gameKey)) return { matchedCount: 1, modifiedCount: 0, upsertedCount: 0 };
        state.push({ ...inserted });
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      const set = recordOf(update.$set);
      const entry = state.find(item => item.gameKey === gameKey);
      const reseeds = entry && isRecord(filter.fetchedAt) && filter.fetchedAt.$lt instanceof Date;
      const sameCount = entry && entry.playerCount === filter.playerCount;
      const sameMoment = entry && filter.fetchedAt instanceof Date && entry.fetchedAt.getTime() === filter.fetchedAt.getTime();
      if (!entry || (!reseeds && (!sameCount || !sameMoment))) return { matchedCount: 0, modifiedCount: 0 };
      entry.appId = requiredText(set.appId);
      entry.playerCount = requiredNumber(set.playerCount);
      if (set.fetchedAt instanceof Date) entry.fetchedAt = set.fetchedAt;
      if (set.lastNotifiedAt instanceof Date) entry.lastNotifiedAt = set.lastNotifiedAt;
      if (set.lastDirection === "up" || set.lastDirection === "down") entry.lastDirection = set.lastDirection;
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
  const guildModel = {
    find: () => ({
      lean: async () => [{
        _id: "guild-1",
        playerCountSubscribed: true,
        playerCountChannelId: "channel-1",
        enabledGames: ["cs2"]
      }]
    }),
    updateOne: async () => ({ matchedCount: 0, modifiedCount: 0 })
  };
  const buildService = () => attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    adminAlert: async () => undefined,
    PlayerCountWatchModel: watchModel,
    PlayerCountSnapshotModel: makeModel().model,
    PlayerCountHistoryModel: { create: async doc => doc, find: () => ({ sort: () => ({ lean: async () => [], limit: () => ({ lean: async () => [] }) }) }) },
    PlayerCountRecordModel: {
      findById: () => ({ lean: async () => ({ _id: "10", gameKey: "cs2", playerCount: 999999, reachedAt: new Date() }) }),
      find: () => ({ lean: async () => [] }),
      updateOne: async () => ({})
    },
    GuildModel: guildModel,
    fetchSteamCurrentPlayers: async appId => ({ appId: String(appId), playerCount: current, success: true }),
    logger: () => undefined
  });
  const client = { channels: { fetch: async (id: string) => ({ id, send: async (payload: unknown) => { sends.push(payload); return payload; } }) } };
  const game = { key: "cs2", name: "Counter-Strike 2", appId: "10" };
  const service = buildService();

  await service.refreshPlayerCountSnapshots([game], null, client);
  assert.equal(itemAt(state, 0).playerCount, 1000);
  assert.equal(sends.length, 0, "prima masuratoare este baseline");

  current = 1100;
  await service.refreshPlayerCountSnapshots([game], null, client);
  assert.equal(sends.length, 0, "fluctuatia sub prag nu trimite alerta");

  current = 1500;
  await Promise.all([
    buildService().refreshPlayerCountSnapshots([game], null, client),
    buildService().refreshPlayerCountSnapshots([game], null, client)
  ]);
  assert.equal(sends.length, 1, "doua instante revendica o singura alerta pentru aceeasi tranzitie");

  current = 2000;
  await service.refreshPlayerCountSnapshots([game], null, client);
  assert.equal(sends.length, 1, "aceeasi directie este suprimata in cooldown");

  current = 1000;
  await service.refreshPlayerCountSnapshots([game], null, client);
  assert.equal(sends.length, 2, "schimbarea directiei poate produce alerta in cooldown");

  current = 50_000;
  await new Promise(resolve => setTimeout(resolve, 2));
  await service.refreshPlayerCountSnapshots([{ ...game, appId: "20" }], null, client);
  assert.equal(sends.length, 2, "un appId corectat in config porneste o masuratoare noua, nu o alerta falsa");
  assert.equal(itemAt(state, 0).appId, "20");
  assert.equal(itemAt(state, 0).playerCount, 50_000);
});

test("interogarile player-count selecteaza si guild-urile cu watchlist implicit (enabledGames gol/absent) prin $or (audit, #1)", async () => {
  const filters: Array<Record<string, unknown>> = [];
  const guildModel = {
    find: (filter: Record<string, unknown>) => { filters.push(filter); return { lean: async () => [] }; },
    updateOne: async () => ({ modifiedCount: 0 })
  };
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    adminAlert: async () => undefined,
    PlayerCountWatchModel: watchModelStub(),
    PlayerCountSnapshotModel: makeModel().model,
    PlayerCountHistoryModel: { create: async doc => doc, find: () => ({ sort: () => ({ lean: async () => [], limit: () => ({ lean: async () => [] }) }) }) },
    PlayerCountRecordModel: { findById: () => ({ lean: async () => null }), find: () => ({ lean: async () => [] }), updateOne: async () => ({}) },
    GuildModel: guildModel,
    fetchSteamCurrentPlayers: async appId => ({ appId: String(appId), playerCount: 500, success: true }),
    logger: () => undefined
  });
  const client = { channels: { fetch: async (id: string) => ({ id, send: async () => undefined }) } };
  await service.refreshPlayerCountSnapshots([{ key: "cs2", name: "CS2", appId: "10" }], null, client);
  const notifyFilter = filters.find(entry => "playerCountChannelId" in entry);
  assert.ok(notifyFilter, "interogarea de notificare este emisa");
  assert.deepEqual(notifyFilter.$or, [{ enabledGames: "cs2" }, { enabledGames: { $size: 0 } }, { enabledGames: null }], "guild-ul cu enabledGames gol/absent este inclus prin $or");
});

test("un varf care creste la fiecare ciclu este salvat mereu, dar anuntat cel mult o data la 24 de ore", async () => {
  const sends: unknown[] = [];
  let stored: { _id: string; playerCount: number; reachedAt: Date; announcedAt?: Date } | null = null;
  let current = 100;
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    PlayerCountHistoryModel: inertModel,
    adminAlert: async () => undefined,
    PlayerCountWatchModel: watchModelStub(),
    PlayerCountSnapshotModel: makeModel().model,
    PlayerCountRecordModel: {
      findById: () => ({ lean: async () => stored }),
      find: () => ({ lean: async () => [] }),
      updateOne: async (_filter, update) => {
        const set = recordOf(update.$set);
        assert.ok(set.reachedAt instanceof Date);
        const announcedAt = set.announcedAt instanceof Date ? set.announcedAt : stored?.announcedAt;
        stored = { _id: "10", playerCount: requiredNumber(set.playerCount), reachedAt: set.reachedAt, ...(announcedAt ? { announcedAt } : {}) };
        return {};
      }
    },
    GuildModel: { find: () => ({ lean: async () => [{ _id: "guild-1", playerCountChannelId: "channel-1" }] }) },
    fetchSteamCurrentPlayers: async appId => ({ appId: String(appId), playerCount: current, success: true }),
    logger: () => undefined
  });
  const client = { channels: { fetch: async (id: string) => ({ id, send: async (payload: unknown) => { sends.push(payload); return payload; } }) } };
  const measure = async (count: number) => {
    current = count;
    await service.refreshPlayerCountSnapshots([{ key: "cs2", name: "Counter-Strike 2", appId: "10" }], null, client);
    return stored;
  };
  await measure(100);
  await measure(110);
  const firstDay = await measure(120);
  assert.equal(firstDay?.playerCount, 120, "maximul se salveaza la fiecare ciclu");
  assert.equal(sends.length, 0, "prima zi de urmarire nu produce recorduri");
  assert.ok(firstDay);
  stored = { ...firstDay, announcedAt: new Date(Date.now() - 25 * 60 * 60_000) };
  await measure(130);
  const later = await measure(140);
  assert.equal(later?.playerCount, 140);
  assert.equal(sends.length, 1, "in urmatoarele 24 de ore pleaca un singur anunt");
  assert.match(JSON.stringify(sends[0]), /Record vechi: \*\*120\*\*/);
});

test("o pornire player-count reluata nu compara cu masuratorile de dinaintea ei (review PR #1141)", async () => {
  const guild: StoredGuild = { _id: "g1", playerCountSubscribed: false, playerCountChannelId: "canal-nou", playerCountInitializing: true, playerCountActivationId: "0123456789abcdef" };
  const watch = createPlayerCountWatchCollection([{ guildId: "g1", gameKey: "cs2", appId: "10", playerCount: 1000, fetchedAt: new Date(Date.now() - 60 * 60_000) }]);
  const sent: unknown[] = [];
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    PlayerCountHistoryModel: inertModel,
    PlayerCountRecordModel: { ...inertModel, findById: () => ({ lean: async () => null }) },
    adminAlert: async () => undefined,
    PlayerCountWatchModel: watch,
    PlayerCountSnapshotModel: makeModel().model,
    GuildModel: createGuildModel(guild),
    fetchSteamCurrentPlayers: async (appId: string | number) => ({ appId: String(appId), playerCount: 5000, success: true }),
    logger: () => undefined
  });
  const client = { user: { id: "bot" }, channels: { fetch: async (id: string) => ({ id, send: async (payload: unknown) => { sent.push(payload); return { id: "m1" }; } }) } };

  await service.refreshPlayerCountSnapshots([{ key: "cs2", name: "Counter-Strike 2", appId: "10" }], null, client);

  assert.equal(guild.playerCountSubscribed, true);
  assert.deepEqual(sent, []);
  assert.deepEqual(watch.records().map(entry => entry.playerCount), [5000], "masuratoarea curenta devine linia de start");
});
