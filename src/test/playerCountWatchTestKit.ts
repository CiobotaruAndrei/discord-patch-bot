import type { PlayerCountWatchRecord } from "../features/player-count/playerCountWatchRepository.js";
import { recordOf } from "../shared/unknownValues.js";

function watchRecord(value: unknown): PlayerCountWatchRecord {
  const raw = recordOf(value);
  return {
    guildId: String(raw.guildId),
    gameKey: String(raw.gameKey),
    appId: String(raw.appId ?? ""),
    playerCount: Number(raw.playerCount),
    fetchedAt: raw.fetchedAt instanceof Date ? raw.fetchedAt : new Date(0)
  };
}

export function createPlayerCountWatchCollection(initial: readonly PlayerCountWatchRecord[] = []) {
  let records = [...initial];
  return {
    records: () => records,
    find: () => ({ lean: async () => records }),
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      if (records.some(entry => entry.guildId === filter.guildId && entry.gameKey === filter.gameKey)) return { matchedCount: 1, upsertedCount: 0 };
      records.push(watchRecord(update.$setOnInsert));
      return { matchedCount: 0, upsertedCount: 1 };
    },
    deleteMany: async (filter: Record<string, unknown>) => {
      const before = records.length;
      records = records.filter(entry => entry.guildId !== filter.guildId);
      return { deletedCount: before - records.length };
    }
  };
}
