import { isRecord, listOf, recordOf } from "../../shared/unknownValues.js";
import type { AdRequestModelLike } from "../../features/ad-protection/adProtectionRepository.js";
import { requiredNumber } from "../requiredValues.js";

type Doc = Record<string, unknown>;

export interface AdStore extends AdRequestModelLike {
  records: Doc[];
}

function elementIndex(list: unknown, expected: Doc): number {
  return listOf(list).findIndex(entry => Object.entries(expected).every(([key, value]) => {
    const actual = recordOf(entry)[key];
    return value instanceof Date ? actual instanceof Date && actual.getTime() === value.getTime() : actual === value;
  }));
}

function applySet(record: Doc, set: Doc, filter: Doc): void {
  for (const [path, value] of Object.entries(set)) {
    const [list = "", position, field = ""] = path.split(".");
    if (position !== "$") {
      record[path] = value;
      continue;
    }
    const expected = recordOf(recordOf(filter[list]).$elemMatch);
    recordOf(listOf(record[list])[elementIndex(record[list], expected)])[field] = value;
  }
}

function clauseMatches(actual: unknown, clause: Doc): boolean {
  if (isRecord(clause.$elemMatch)) return elementIndex(actual, clause.$elemMatch) >= 0;
  if ("$in" in clause) return listOf(clause.$in).includes(actual);
  if ("$gt" in clause) return actual instanceof Date && clause.$gt instanceof Date && actual.getTime() > clause.$gt.getTime();
  if ("$lte" in clause) return actual instanceof Date && clause.$lte instanceof Date && actual.getTime() <= clause.$lte.getTime();
  if ("$lt" in clause) return typeof actual === "number" && typeof clause.$lt === "number" && actual < clause.$lt;
  return false;
}

function matches(record: Doc, filter: Doc): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    const actual = record[key];
    if (typeof expected === "object" && expected !== null && !(expected instanceof Date)) {
      if (!clauseMatches(actual, recordOf(expected))) return false;
      continue;
    }
    if (actual !== expected) return false;
  }
  return true;
}

function applyPush(record: Doc, push: Doc): void {
  for (const [key, value] of Object.entries(push)) {
    const list = record[key];
    if (!Array.isArray(list)) continue;
    if (isRecord(value) && "$each" in value) {
      list.push(...listOf(value.$each));
      const slice = value.$slice;
      if (typeof slice === "number" && slice < 0) record[key] = list.slice(slice);
      continue;
    }
    list.push(value);
  }
}

export function adStore(records: Doc[] = []): AdStore {
  return {
    records,
    findOne(filter: Doc) {
      const found = records.find(record => matches(record, filter)) ?? null;
      return { lean: async (): Promise<Doc | null> => (found ? structuredClone(found) : null) };
    },
    find(filter: Doc) {
      const found = records.filter(record => matches(record, filter));
      return {
        sort: () => ({
          limit: (count: number) => ({ lean: async (): Promise<Doc[]> => found.slice(0, count).map(record => structuredClone(record)) })
        })
      };
    },
    async updateOne(filter: Doc, update: Doc, options?: Doc) {
      const existing = records.find(record => matches(record, filter));
      if (!existing) {
        if (options?.upsert && isRecord(update.$setOnInsert)) {
          records.push(structuredClone(update.$setOnInsert));
          return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
        }
        return { matchedCount: 0, modifiedCount: 0 };
      }
      for (const [key, delta] of Object.entries(recordOf(update.$inc))) {
        const current = existing[key];
        existing[key] = (typeof current === "number" ? current : 0) + requiredNumber(delta);
      }
      if (isRecord(update.$push)) applyPush(existing, update.$push);
      if (isRecord(update.$set)) applySet(existing, update.$set, filter);
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async updateMany(filter: Doc, update: Doc) {
      for (const record of records.filter(entry => matches(entry, filter))) Object.assign(record, update.$set);
      return undefined;
    }
  };
}
