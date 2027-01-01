import { isRecord, listOf, recordOf } from "../../shared/unknownValues.js";
import type { RaidIncidentModelLike } from "../../features/anti-raid/antiRaidIncidentRepository.js";
import { requiredNumber } from "../requiredValues.js";

type Doc = Record<string, unknown>;

export interface RaidIncidentStore extends RaidIncidentModelLike {
  records: Doc[];
}

function pathValue(record: Doc, path: string): unknown {
  if (!path.includes(".")) return record[path];
  const [head = "", ...rest] = path.split(".");
  const branch = record[head];
  if (!Array.isArray(branch)) return undefined;
  const tail = rest.join(".");
  if (/^\d+$/.test(tail)) return branch[Number(tail)];
  return branch.map(entry => recordOf(entry)[tail]);
}

function elemMatches(actual: unknown, clause: Doc): boolean {
  if (!Array.isArray(actual)) return false;
  return actual.some(item => matches(recordOf(item), clause));
}

function clauseMatches(actual: unknown, clause: Doc): boolean {
  if ("$elemMatch" in clause) return elemMatches(actual, recordOf(clause.$elemMatch));
  if ("$ne" in clause) {
    const expected = clause.$ne;
    if (Array.isArray(actual)) return !actual.includes(expected);
    return actual !== expected;
  }
  if ("$lte" in clause) {
    const limit = requiredNumber(clause.$lte);
    return Array.isArray(actual) ? actual.some(item => requiredNumber(item) <= limit) : requiredNumber(actual) <= limit;
  }
  if ("$gt" in clause) return requiredNumber(actual) > requiredNumber(clause.$gt);
  if ("$exists" in clause) return (actual !== undefined) === clause.$exists;
  return false;
}

function matches(record: Doc, filter: Doc): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    const actual = pathValue(record, key);
    if (typeof expected === "object" && expected !== null && !(expected instanceof Date)) {
      if (!clauseMatches(actual, recordOf(expected))) return false;
      continue;
    }
    if (Array.isArray(actual)) {
      if (!actual.includes(expected)) return false;
      continue;
    }
    if (actual !== expected) return false;
  }
  return true;
}

function positionalIndex(record: Doc, filter: Doc): number {
  for (const [key, expected] of Object.entries(filter)) {
    const branch = record[key];
    if (!Array.isArray(branch)) continue;
    if (!isRecord(expected) || !("$elemMatch" in expected)) continue;
    const elemClause = recordOf(expected.$elemMatch);
    return branch.findIndex(item => matches(recordOf(item), elemClause));
  }
  return -1;
}

function applySet(record: Doc, set: Doc): void {
  for (const [key, value] of Object.entries(set)) {
    if (!key.includes(".$.")) {
      record[key] = value;
      continue;
    }
    const [head = "", , field = ""] = key.split(".");
    const branch = record[head];
    if (!Array.isArray(branch)) continue;
    const index = requiredNumber(record.__positional ?? -1);
    const entry = index >= 0 ? branch[index] : undefined;
    if (isRecord(entry)) entry[field] = value;
  }
}

function applyPush(record: Doc, push: Doc): void {
  for (const [key, value] of Object.entries(push)) {
    if (key.includes(".$.")) {
      const [head = "", , field = ""] = key.split(".");
      const branch = record[head];
      const index = requiredNumber(record.__positional ?? -1);
      const entry = Array.isArray(branch) && index >= 0 ? branch[index] : undefined;
      if (isRecord(entry)) {
        const target = entry[field];
        if (Array.isArray(target)) target.push(value);
      }
      continue;
    }
    if (record[key] === undefined) record[key] = [];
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

function indexedActiveKey(record: Doc): unknown {
  return "activeKey" in record ? record.activeKey : undefined;
}

export function raidIncidentStore(records: Doc[] = []): RaidIncidentStore {
  function sortedCopy(found: Doc[]): Doc[] {
    return [...found].sort((left, right) => {
      const leftStart = left.startedAt instanceof Date ? left.startedAt.getTime() : 0;
      const rightStart = right.startedAt instanceof Date ? right.startedAt.getTime() : 0;
      return rightStart - leftStart;
    });
  }

  return {
    records,
    findOne(filter: Doc) {
      const found = sortedCopy(records.filter(record => matches(record, filter)));
      const lean = async (): Promise<Doc | null> => (found[0] ? structuredClone(found[0]) : null);
      return { sort: () => ({ lean }), lean };
    },
    find(filter: Doc) {
      const found = sortedCopy(records.filter(record => matches(record, filter)));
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
          const inserted = structuredClone(update.$setOnInsert);
          const activeKey = indexedActiveKey(inserted);
          if (activeKey !== undefined && records.some(record => indexedActiveKey(record) === activeKey)) {
            throw Object.assign(new Error("E11000 duplicate key error collection: activeKey"), { code: 11000 });
          }
          records.push(inserted);
          return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
        }
        return { matchedCount: 0, modifiedCount: 0 };
      }
      const nextActiveKey = recordOf(update.$set).activeKey;
      if (nextActiveKey !== undefined && records.some(record => record !== existing && indexedActiveKey(record) === nextActiveKey)) {
        throw Object.assign(new Error("E11000 duplicate key error collection: activeKey"), { code: 11000 });
      }
      existing.__positional = positionalIndex(existing, filter);
      if (isRecord(update.$push)) applyPush(existing, update.$push);
      if (isRecord(update.$set)) applySet(existing, update.$set);
      for (const key of Object.keys(recordOf(update.$unset))) delete existing[key];
      if (isRecord(update.$pull)) {
        for (const [key, value] of Object.entries(update.$pull)) {
          const list = existing[key];
          if (Array.isArray(list)) existing[key] = list.filter(item => !(isRecord(value) ? matches(recordOf(item), value) : item === value));
        }
      }
      delete existing.__positional;
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
}
