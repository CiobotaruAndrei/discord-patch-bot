import { inertModel } from "../app/inertRuntimeModels.js";
import test from "node:test";
import assert from "node:assert/strict";
import attachPlayerCountSnapshots from "../../features/player-count/playerCountSnapshotService.js";
import type { PlayerCountRecordLeanDoc } from "../../features/player-count/playerCountTypes.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import { createPlayerCountWatchCollection } from "../playerCountWatchTestKit.js";
import { requiredNumber } from "../requiredValues.js";
import { textFrom } from "../../shared/plainValues.js";

const HOUR_MS = 3_600_000;

function harness(record: PlayerCountRecordLeanDoc) {
  const state = { record, playerCount: 125, listFails: false };
  const failing = new Set<string>();
  const sent: string[] = [];
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    PlayerCountHistoryModel: inertModel,
    adminAlert: async () => undefined,
    PlayerCountWatchModel: createPlayerCountWatchCollection(),
    PlayerCountSnapshotModel: { updateOne: async () => ({}), find: () => ({ lean: async () => [] }) },
    PlayerCountRecordModel: {
      findById: () => ({ lean: async () => ({ ...state.record }) }),
      find: () => ({ lean: async () => [] }),
      updateOne: async (_filter, update) => {
        const next: Record<string, unknown> = { ...state.record, ...recordOf(update.$set) };
        for (const field of Object.keys(recordOf(update.$unset))) delete next[field];
        const missed = next.missedAnnouncement;
        const reachedAt = next.reachedAt;
        const announcedAt = next.announcedAt;
        state.record = {
          _id: "10",
          gameKey: "cs2",
          playerCount: requiredNumber(next.playerCount),
          ...(reachedAt instanceof Date ? { reachedAt } : {}),
          ...(announcedAt instanceof Date ? { announcedAt } : {}),
          ...(missed ? { missedAnnouncement: {
            previousCount: requiredNumber(valueAt(missed, "previousCount")),
            guildIds: valueAt(missed, "guildIds") === null ? null : listOf(valueAt(missed, "guildIds")).map(textFrom)
          } } : {})
        };
        return {};
      }
    },
    GuildModel: {
      find: filter => ({
        lean: async () => {
          if (state.listFails) throw new Error("mongo down");
          const wanted = valueAt(filter, "_id", "$in");
          return ["g1", "g2"].filter(id => !Array.isArray(wanted) || wanted.includes(id)).map(id => ({ _id: id, playerCountChannelId: `ch-${id}`, playerCountSubscribed: true }));
        }
      })
    },
    fetchSteamCurrentPlayers: async appId => ({ appId: String(appId), playerCount: state.playerCount, success: true }),
    logger: () => undefined
  });
  const client = {
    channels: {
      fetch: async (id: string) => ({
        id,
        send: async () => {
          if (failing.has(id)) throw new Error("Discord 503");
          sent.push(id);
        }
      })
    }
  };
  const refresh = () => service.refreshPlayerCountSnapshots([{ key: "cs2", name: "CS2", appId: "10" }], null, client);
  return { state, failing, sent, refresh };
}

test("record de jucatori: serverul ratat primeste anuntul la verificarea urmatoare, fara duplicat in celelalte", async () => {
  const { state, failing, sent, refresh } = harness({ _id: "10", gameKey: "cs2", playerCount: 100, reachedAt: new Date("2026-01-01") });
  failing.add("ch-g2");
  await refresh();
  assert.deepEqual(sent, ["ch-g1"]);
  assert.deepEqual(state.record.missedAnnouncement, { previousCount: 100, guildIds: ["g2"] });

  failing.clear();
  await refresh();
  await refresh();
  assert.deepEqual(sent, ["ch-g1", "ch-g2"]);
  assert.equal(state.record.missedAnnouncement, undefined);
});

test("record de jucatori: daca lista serverelor nu poate fi citita, anuntul nu se pierde", async () => {
  const at = new Date(Date.now() - HOUR_MS);
  const { sent, refresh, state } = harness({ _id: "10", gameKey: "cs2", playerCount: 125, reachedAt: at, announcedAt: at, missedAnnouncement: { previousCount: 100, guildIds: null } });
  await refresh();
  assert.deepEqual(sent, ["ch-g1", "ch-g2"]);
  assert.equal(state.record.missedAnnouncement, undefined);
});

test("record de jucatori: un anunt ratat de peste 24 de ore nu se mai trimite", async () => {
  const at = new Date(Date.now() - 25 * HOUR_MS);
  const { sent, refresh, state } = harness({ _id: "10", gameKey: "cs2", playerCount: 125, reachedAt: at, announcedAt: at, missedAnnouncement: { previousCount: 100, guildIds: ["g2"] } });
  await refresh();
  assert.deepEqual(sent, []);
  assert.equal(state.record.missedAnnouncement, undefined);
});

function changeHarness(measuredHoursAgo: number, failingGuildId: string | null = null) {
  const measuredAt = new Date(Date.now() - measuredHoursAgo * HOUR_MS);
  const collection = createPlayerCountWatchCollection(["g1", "g2"].map(guildId => ({ guildId, gameKey: "cs2", appId: "10", playerCount: 1000, fetchedAt: measuredAt })));
  const sent: string[] = [];
  let recordReads = 0;
  const service = attachPlayerCountSnapshots.createPlayerCountSnapshotService({
    PlayerCountHistoryModel: inertModel,
    adminAlert: async () => undefined,
    PlayerCountWatchModel: {
      ...collection,
      updateOne: async (filter, update) => {
        if (filter.guildId === failingGuildId) throw new Error("mongo down");
        return "$lt" in recordOf(filter.fetchedAt) ? collection.updateOne(filter, update) : { matchedCount: 1, modifiedCount: 1 };
      }
    },
    PlayerCountSnapshotModel: { updateOne: async () => ({}), find: () => ({ lean: async () => [] }) },
    PlayerCountRecordModel: {
      findById: () => { recordReads += 1; return { lean: async () => ({ _id: "10", gameKey: "cs2", playerCount: 999_999, reachedAt: measuredAt }) }; },
      find: () => ({ lean: async () => [] }),
      updateOne: async () => ({})
    },
    GuildModel: { find: () => ({ lean: async () => ["g1", "g2"].map(id => ({ _id: id, playerCountChannelId: `ch-${id}`, playerCountSubscribed: true })) }) },
    fetchSteamCurrentPlayers: async appId => ({ appId: String(appId), playerCount: 5000, success: true }),
    logger: () => undefined
  });
  const client = { channels: { fetch: async (id: string) => ({ id, send: async () => { sent.push(id); } }) } };
  const refresh = () => service.refreshPlayerCountSnapshots([{ key: "cs2", name: "CS2", appId: "10" }], null, client);
  return { collection, sent, refresh, recordReads: () => recordReads };
}

test("schimbare de jucatori: o eroare la un server nu opreste celelalte servere si nici verificarea recordului", async () => {
  const { sent, refresh, recordReads } = changeHarness(1, "g1");
  const result = await refresh();
  assert.deepEqual(sent, ["ch-g2"]);
  assert.equal(recordReads(), 1);
  assert.equal(result.failed, 0);
});

test("schimbare de jucatori: o masuratoare veche devine linie de start, nu alerta", async () => {
  const { collection, sent, refresh } = changeHarness(24 * 60);
  await refresh();
  assert.deepEqual(sent, []);
  assert.deepEqual(collection.records().map(entry => entry.playerCount), [5000, 5000]);
});
