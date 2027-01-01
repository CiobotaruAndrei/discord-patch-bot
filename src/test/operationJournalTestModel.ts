import type { OperationJournalDoc, OperationJournalModelLike, OperationJournalStatus } from "../shared/operationJournalEngine.js";
import { recordOf } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";
import { requiredNumber, requiredText } from "./requiredValues.js";

const JOURNAL_STATUSES: readonly OperationJournalStatus[] = ["pending", "leased", "done", "superseded", "failed"];

function clone(doc: OperationJournalDoc | null): OperationJournalDoc | null {
  return doc ? { ...doc } : null;
}

function textField(fields: Record<string, unknown>, key: string, fallback: string): string {
  const value = fields[key];
  return typeof value === "string" ? value : fallback;
}

function numberField(fields: Record<string, unknown>, key: string, fallback: number): number {
  const value = fields[key];
  return typeof value === "number" ? value : fallback;
}

function dateField(fields: Record<string, unknown>, key: string, fallback: Date): Date {
  const value = fields[key];
  return value instanceof Date ? value : fallback;
}

function nullableText(fields: Record<string, unknown>, key: string, fallback: string | null): string | null {
  if (!(key in fields)) return fallback;
  const value = fields[key];
  return value === null ? null : typeof value === "string" ? value : fallback;
}

function nullableDate(fields: Record<string, unknown>, key: string, fallback: Date | null): Date | null {
  if (!(key in fields)) return fallback;
  const value = fields[key];
  return value === null ? null : value instanceof Date ? value : fallback;
}

function statusField(fields: Record<string, unknown>, fallback: OperationJournalStatus): OperationJournalStatus {
  return JOURNAL_STATUSES.find(status => status === fields.status) ?? fallback;
}

export function withFields(base: OperationJournalDoc, fields: Record<string, unknown>): OperationJournalDoc {
  return {
    _id: base._id,
    kind: textField(fields, "kind", base.kind),
    payload: "payload" in fields ? fields.payload : base.payload,
    schemaVersion: numberField(fields, "schemaVersion", base.schemaVersion),
    resourceKey: textField(fields, "resourceKey", base.resourceKey),
    resourceVersion: textField(fields, "resourceVersion", base.resourceVersion),
    status: statusField(fields, base.status),
    attempts: numberField(fields, "attempts", base.attempts),
    leaseVersion: numberField(fields, "leaseVersion", base.leaseVersion),
    lockedBy: nullableText(fields, "lockedBy", base.lockedBy ?? null),
    lockedUntil: nullableDate(fields, "lockedUntil", base.lockedUntil ?? null),
    lastError: nullableText(fields, "lastError", base.lastError ?? null),
    createdAt: dateField(fields, "createdAt", base.createdAt),
    updatedAt: dateField(fields, "updatedAt", base.updatedAt)
  };
}

function emptyRow(key: string): OperationJournalDoc {
  const epoch = new Date(0);
  return {
    _id: key, kind: "", payload: null, schemaVersion: 0, resourceKey: "", resourceVersion: "",
    status: "pending", attempts: 0, leaseVersion: 0, createdAt: epoch, updatedAt: epoch
  };
}

export function createOperationJournalTestModel(): OperationJournalModelLike {
  const rows = new Map<string, OperationJournalDoc>();
  return {
    findOne(filter) {
      return { lean: async () => {
        if (filter._id !== undefined) return clone(rows.get(requiredText(filter._id)) ?? null);
        const resourceKey = filter.resourceKey;
        const after = valueAt(filter, "resourceVersion", "$gt");
        return clone(Array.from(rows.values()).find(row => row.resourceKey === resourceKey && typeof after === "string" && row.resourceVersion > after) ?? null);
      } };
    },
    findOneAndUpdate(filter, update) {
      return {
        lean: async () => {
          const key = requiredText(filter._id);
          const current = rows.get(key);
          if (!current || current.status === "done") return null;
          const increment = recordOf(update.$inc);
          const updated = withFields(current, recordOf(update.$set));
          const next: OperationJournalDoc = {
            ...updated,
            attempts: current.attempts + requiredNumber(increment.attempts ?? 0),
            leaseVersion: current.leaseVersion + requiredNumber(increment.leaseVersion ?? 0)
          };
          rows.set(key, next);
          return clone(next);
        }
      };
    },
    async updateOne(filter, update, options) {
      const key = requiredText(filter._id);
      const current = rows.get(key);
      const insert = update.$setOnInsert && typeof update.$setOnInsert === "object" ? recordOf(update.$setOnInsert) : null;
      if (!current && options?.upsert === true && insert) {
        rows.set(key, withFields(emptyRow(key), insert));
        return { matchedCount: 0, modifiedCount: 0 };
      }
      if (!current) return { matchedCount: 0, modifiedCount: 0 };
      if (filter.status && filter.status !== current.status) return { matchedCount: 0, modifiedCount: 0 };
      if (filter.lockedBy && filter.lockedBy !== current.lockedBy) return { matchedCount: 0, modifiedCount: 0 };
      if (filter.leaseVersion && filter.leaseVersion !== current.leaseVersion) return { matchedCount: 0, modifiedCount: 0 };
      rows.set(key, withFields(current, recordOf(update.$set)));
      return { matchedCount: 1, modifiedCount: 1 };
    },
    find() {
      return { sort: () => ({ limit: () => ({ lean: async () => [] }) }) };
    }
  };
}
