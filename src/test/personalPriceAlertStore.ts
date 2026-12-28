import { isRecord, recordOf } from "../shared/unknownValues.js";
import type { PersonalPriceAlertModelLike } from "../features/personal-alerts/personalPriceAlertRepository.js";

type Doc = Record<string, unknown>;

function comparable(value: unknown): unknown {
  return value instanceof Date ? value.getTime() : value ?? null;
}

function matches(record: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([key, expected]) => isRecord(expected) && "$ne" in expected
    ? comparable(record[key]) !== comparable(expected.$ne)
    : comparable(record[key]) === comparable(expected));
}

export function personalPriceAlertStore(records: Doc[] = []): PersonalPriceAlertModelLike & { records: Doc[] } {
  return {
    records,
    find: filter => ({ sort: () => ({ lean: async () => records.filter(record => matches(record, filter)).map(record => ({ ...record })) }) }),
    updateOne: async (filter, update, options) => {
      const found = records.find(record => matches(record, filter));
      if (found) Object.assign(found, recordOf(update.$set));
      else if (options?.upsert === true) records.push({ ...filter, ...recordOf(update.$set) });
    },
    updateMany: async (filter, update) => {
      for (const record of records.filter(candidate => matches(candidate, filter))) Object.assign(record, recordOf(update.$set));
    },
    deleteOne: async filter => {
      const index = records.findIndex(record => matches(record, filter));
      if (index < 0) return { deletedCount: 0 };
      records.splice(index, 1);
      return { deletedCount: 1 };
    }
  };
}
