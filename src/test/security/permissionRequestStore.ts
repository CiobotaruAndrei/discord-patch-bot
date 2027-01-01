import { isRecord, listOf, recordOf } from "../../shared/unknownValues.js";
import type { PermissionRequestModelLike } from "../../features/moderation-guard/permissionRequestRepository.js";
import { requiredNumber } from "../requiredValues.js";

type Doc = Record<string, unknown>;

function matches(record: Doc, filter: Doc): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    const actual = record[key];
    if (Array.isArray(actual)) {
      if (isRecord(expected) ? actual.includes(expected.$ne) : !actual.includes(expected)) return false;
      continue;
    }
    if (typeof expected === "object" && expected !== null && !(expected instanceof Date)) {
      const clause = recordOf(expected);
      if ("$in" in clause && !listOf(clause.$in).includes(actual)) return false;
      if ("$gt" in clause) {
        const bound = clause.$gt;
        const passes = actual instanceof Date && bound instanceof Date
          ? actual.getTime() > bound.getTime()
          : typeof actual === "number" && typeof bound === "number" && actual > bound;
        if (!passes) return false;
      }
      if ("$lte" in clause && !(actual instanceof Date && clause.$lte instanceof Date && actual.getTime() <= clause.$lte.getTime())) return false;
      continue;
    }
    if (actual !== expected) return false;
  }
  return true;
}

export interface PermissionRequestStore extends PermissionRequestModelLike {
  records: Doc[];
}

export function permissionRequestStore(records: Doc[] = []): PermissionRequestStore {
  return {
    records,
    findOne(filter: Doc) {
      const found = records.find(record => matches(record, filter)) ?? null;
      return { lean: async (): Promise<Doc | null> => (found ? { ...found } : null) };
    },
    find(filter: Doc) {
      const found = records.filter(record => matches(record, filter));
      return { sort: () => ({ limit: () => ({ lean: async (): Promise<Doc[]> => found.map(record => ({ ...record })) }) }) };
    },
    async updateOne(filter: Doc, update: Doc, options?: Doc) {
      const existing = records.find(record => matches(record, filter));
      if (!existing) {
        if (options?.upsert && isRecord(update.$setOnInsert)) {
          records.push(update.$setOnInsert);
          return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
        }
        return { matchedCount: 0, modifiedCount: 0 };
      }
      if (update.$set) Object.assign(existing, update.$set);
      for (const [field, delta] of Object.entries(recordOf(update.$inc))) {
        const current = existing[field];
        existing[field] = (typeof current === "number" ? current : 0) + requiredNumber(delta);
      }
      for (const [field, value] of Object.entries(recordOf(update.$push))) existing[field] = [...listOf(existing[field]), value];
      for (const field of Object.keys(recordOf(update.$unset))) delete existing[field];
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async updateMany(filter: Doc, update: Doc) {
      const affected = records.filter(entry => matches(entry, filter));
      for (const record of affected) {
        if (update.$set) Object.assign(record, update.$set);
        for (const field of Object.keys(recordOf(update.$unset))) delete record[field];
      }
      return { matchedCount: affected.length, modifiedCount: affected.length };
    }
  };
}
