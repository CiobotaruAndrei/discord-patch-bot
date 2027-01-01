import { isRecord, recordOf } from "../shared/unknownValues.js";
import type { ModerationCaseModelLike } from "../features/moderation/moderationCaseRepository.js";
import { itemAt } from "./itemAt.js";
import { requiredNumber } from "./requiredValues.js";

type Doc = Record<string, unknown>;

export interface ModerationCaseStore extends ModerationCaseModelLike {
  records: Doc[];
}

function comparable(value: unknown): unknown {
  return value instanceof Date ? value.getTime() : value;
}

function matches(record: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = record[key];
    if (!isRecord(expected) || expected instanceof Date) return comparable(actual) === comparable(expected);
    if (expected.$type === "date" && !(actual instanceof Date)) return false;
    if ("$ne" in expected && comparable(actual) === comparable(expected.$ne)) return false;
    if (Array.isArray(expected.$in) && !expected.$in.includes(actual)) return false;
    if ("$gt" in expected && !(requiredNumber(comparable(actual)) > requiredNumber(comparable(expected.$gt)))) return false;
    if ("$lte" in expected && !(requiredNumber(comparable(actual)) <= requiredNumber(comparable(expected.$lte)))) return false;
    return true;
  });
}

export function moderationCaseStore(records: Doc[] = []): ModerationCaseStore {
  return {
    records,
    findOne: filter => ({ lean: async () => records.find(record => matches(record, filter)) ?? null }),
    find: filter => ({
      sort: spec => ({
        limit: count => ({
          lean: async () => {
            const [field, direction] = itemAt(Object.entries(spec), 0);
            return records.filter(record => matches(record, filter))
              .sort((left, right) => direction * (requiredNumber(comparable(left[field])) - requiredNumber(comparable(right[field]))))
              .slice(0, count);
          }
        })
      })
    }),
    updateOne: async (filter, update, options) => {
      const found = records.find(record => matches(record, filter));
      if (found) {
        Object.assign(found, recordOf(update.$set));
        return { matchedCount: 1, modifiedCount: update.$set ? 1 : 0, upsertedCount: 0 };
      }
      if (options?.upsert !== true) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
      records.push({ ...recordOf(update.$setOnInsert) });
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    },
    updateMany: async (filter, update) => {
      for (const record of records.filter(candidate => matches(candidate, filter))) Object.assign(record, recordOf(update.$set));
    },
    deleteOne: async filter => {
      const index = records.findIndex(record => matches(record, filter));
      if (index >= 0) records.splice(index, 1);
    }
  };
}
