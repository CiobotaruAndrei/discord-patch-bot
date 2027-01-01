import type { PlayerCountWatchRecord } from "../features/player-count/playerCountWatchRepository.js";
import { recordOf } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";
import { itemAt } from "./itemAt.js";
import { requiredNumber, requiredText } from "./requiredValues.js";
import { textFrom } from "../shared/plainValues.js";

function watchRecord(value: unknown): PlayerCountWatchRecord {
  const raw = recordOf(value);
  return {
    guildId: requiredText(raw.guildId),
    gameKey: requiredText(raw.gameKey),
    appId: textFrom(raw.appId),
    playerCount: requiredNumber(raw.playerCount),
    fetchedAt: raw.fetchedAt instanceof Date ? raw.fetchedAt : new Date(0)
  };
}

export function createPlayerCountWatchCollection(initial: readonly PlayerCountWatchRecord[] = []) {
  let records = [...initial];
  return {
    records: () => records,
    find: () => ({ lean: async () => records }),
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const index = records.findIndex(entry => entry.guildId === filter.guildId && entry.gameKey === filter.gameKey);
      const olderThan = valueAt(filter, "fetchedAt", "$lt");
      if (index >= 0 && olderThan instanceof Date) {
        if (itemAt(records, index).fetchedAt >= olderThan) throw Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
        records[index] = watchRecord({ ...filter, ...recordOf(update.$set) });
        return { matchedCount: 1, upsertedCount: 0 };
      }
      if (index >= 0) return { matchedCount: 1, upsertedCount: 0 };
      records.push(watchRecord({ ...filter, ...recordOf(update.$set), ...recordOf(update.$setOnInsert) }));
      return { matchedCount: 0, upsertedCount: 1 };
    },
    deleteMany: async (filter: Record<string, unknown>) => {
      const before = records.length;
      records = records.filter(entry => entry.guildId !== filter.guildId);
      return { deletedCount: before - records.length };
    }
  };
}
