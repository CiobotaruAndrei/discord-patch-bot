import { isRecord } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";
import type { GuildSettings } from "../features/guild-config/guildSettingsTypes.js";

export type StoredGuild = GuildSettings & Record<string, unknown>;
type MongoFilter = Record<string, unknown>;
type MongoUpdate = Record<string, unknown>;

function getPath(target: StoredGuild, path: string): unknown {
  let cursor: unknown = target;
  for (const part of path.split(".")) {
    if (!isRecord(cursor)) return undefined;
    cursor = cursor[part];
  }
  return cursor;
}

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  const last = parts.pop();
  if (last === undefined) return;
  let cursor = target;
  for (const part of parts) {
    const next = cursor[part];
    if (isRecord(next)) {
      cursor = next;
      continue;
    }
    const created: Record<string, unknown> = {};
    cursor[part] = created;
    cursor = created;
  }
  cursor[last] = value;
}

function unsetPath(target: Record<string, unknown>, path: string): void {
  const parts = path.split(".");
  const last = parts.pop();
  if (last === undefined) return;
  let cursor = target;
  for (const part of parts) {
    const next = cursor[part];
    if (!isRecord(next)) return;
    cursor = next;
  }
  delete cursor[last];
}

function matchesPull(item: unknown, spec: unknown): boolean {
  if (isRecord(spec)) {
    if (!isRecord(item)) return false;
    return Object.entries(spec).every(([key, value]) => item[key] === value);
  }
  return item === spec;
}

function pullPath(target: StoredGuild, path: string, spec: unknown): void {
  const current = getPath(target, path);
  if (!Array.isArray(current)) return;
  setPath(target, path, current.filter(item => !matchesPull(item, spec)));
}

function pushPath(target: StoredGuild, path: string, spec: unknown): void {
  const current = getPath(target, path);
  const next = Array.isArray(current) ? [...current] : [];
  const values = isRecord(spec) && Array.isArray(spec.$each) ? spec.$each : [spec];
  next.push(...values);
  if (isRecord(spec) && typeof spec.$slice === "number") {
    setPath(target, path, spec.$slice < 0 ? next.slice(spec.$slice) : next.slice(0, spec.$slice));
    return;
  }
  setPath(target, path, next);
}

function matchesValue(actual: unknown, condition: unknown): boolean {
  if (isRecord(condition) && Object.prototype.hasOwnProperty.call(condition, "$ne")) {
    const expected = condition.$ne;
    if (Array.isArray(actual)) return !actual.some(item => String(item) === String(expected));
    return actual !== expected;
  }
  if (isRecord(condition) && typeof condition.$size === "number") return Array.isArray(actual) && actual.length === condition.$size;
  if (condition === null) return actual === null || actual === undefined;
  if (Array.isArray(actual) && !Array.isArray(condition)) return actual.includes(condition);
  return actual === condition;
}

function matchesFilter(guild: StoredGuild, filter: MongoFilter): boolean {
  return Object.entries(filter).every(([path, condition]) => path === "$or" && Array.isArray(condition)
    ? condition.some(branch => isRecord(branch) && matchesFilter(guild, branch))
    : matchesValue(getPath(guild, path), condition));
}

function applyUpdate(guild: StoredGuild, update: MongoUpdate): void {
  const setDoc = update.$set;
  if (isRecord(setDoc)) {
    for (const [path, value] of Object.entries(setDoc)) setPath(guild, path, value);
  }

  const unsetDoc = update.$unset;
  if (isRecord(unsetDoc)) {
    for (const path of Object.keys(unsetDoc)) unsetPath(guild, path);
  }

  const pushDoc = update.$push;
  if (isRecord(pushDoc)) {
    for (const [path, spec] of Object.entries(pushDoc)) pushPath(guild, path, spec);
  }

  const pullDoc = update.$pull;
  if (isRecord(pullDoc)) {
    for (const [path, spec] of Object.entries(pullDoc)) pullPath(guild, path, spec);
  }
}

function cloneGuild(guild: StoredGuild): StoredGuild {
  return structuredClone(guild);
}

export function createGuildModel(guild: StoredGuild) {
  return {
    updateOne: async (filter: MongoFilter, update: MongoUpdate | MongoUpdate[], options: Record<string, unknown> = {}) => {
      if (Array.isArray(update)) throw new Error("pipeline update nu e suportat de store-ul in memorie");
      if (!matchesFilter(guild, filter)) {
        if (!options.upsert || typeof filter._id !== "string") return { matchedCount: 0, modifiedCount: 0 };
        guild._id = filter._id;
      }
      applyUpdate(guild, update);
      return { matchedCount: 1, modifiedCount: 1 };
    },
    find: (filter: MongoFilter) => ({
      lean: async () => matchesFilter(guild, filter) ? [cloneGuild(guild)] : []
    }),
    countDocuments: async (filter: MongoFilter) => (matchesFilter(guild, filter) ? 1 : 0),
    exists: async (filter: MongoFilter) => matchesFilter(guild, filter) ? { _id: guild._id } : null
  };
}


export function createSeenCollection(keyFields: readonly string[]) {
  const documents = new Map<string, Record<string, unknown>>();
  const pick = (filter: Record<string, unknown>) => Object.fromEntries(keyFields.map(field => [field, filter[field]]));
  const keyOf = (filter: Record<string, unknown>) => keyFields.map(field => String(filter[field])).join("|");
  const insert = (filter: Record<string, unknown>) => {
    const key = keyOf(filter);
    if (documents.has(key)) return false;
    documents.set(key, pick(filter));
    return true;
  };
  return {
    keys: () => new Set(documents.keys()),
    updateOne: async (filter: MongoFilter) => ({ upsertedCount: insert(filter) ? 1 : 0 }),
    updateMany: async () => ({ matchedCount: 0, modifiedCount: 0 }),
    deleteOne: async (filter: MongoFilter) => ({ deletedCount: documents.delete(keyOf(filter)) ? 1 : 0 }),
    find: (filter: MongoFilter) => ({
      lean: async () => [...documents.values()].filter(document => Object.entries(filter).every(([field, value]) => document[field] === value))
    }),
    bulkWrite: async (ops: unknown[]) => {
      let upsertedCount = 0;
      for (const op of ops) {
        const filter = valueAt(op, "updateOne", "filter");
        if (isRecord(filter) && insert(filter)) upsertedCount += 1;
      }
      return { upsertedCount };
    }
  };
}
