import { createOutboxRuntime, OutboxJob } from "../features/notification-outbox/notificationOutbox.js";
import { recordOf } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";
import { requiredText } from "./requiredValues.js";

function textOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function dueTime(job: OutboxJob): number {
  return job.availableAt ? new Date(job.availableAt).getTime() : Number.NaN;
}

type OutboxRuntimeDeps = Parameters<typeof createOutboxRuntime>[0];
export type OutboxModelMock = OutboxRuntimeDeps["NotificationOutboxModel"];
export type OutboxSentModelMock = OutboxRuntimeDeps["NotificationOutboxSentModel"];

export function makeFakeModel(jobs: OutboxJob[], initialSent: string[] = [], enforceUniqueDedupe = false) {
  const created: Record<string, unknown>[] = [];
  const deleted: unknown[] = [];
  const updated: Array<{ filter: unknown; update: unknown }> = [];
  const claims: Array<{ filter: unknown; update: unknown; options: unknown }> = [];
  const finds: unknown[] = [];
  const sentKeys = new Set<string>(initialSent);
  const pending = [...jobs];
  const model: OutboxModelMock = {
    create: async (doc: Record<string, unknown>) => {
      if (enforceUniqueDedupe && doc.dedupeKey && created.some(existing => existing.dedupeKey === doc.dedupeKey)) {
        throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
      }
      created.push(doc);
      return doc;
    },
    findOneAndUpdate: async (filter: unknown, update: unknown, options?: unknown) => {
      claims.push({ filter, update, options });
      const andClauses = valueAt(filter, "$and");
      const requiresDeliveredPending = Array.isArray(andClauses) && andClauses.some(clause => recordOf(clause).status === "delivered-pending");
      const idx = requiresDeliveredPending
        ? pending.findIndex(candidate => candidate.status === "delivered-pending")
        : 0;
      if (idx < 0 || idx >= pending.length) return null;
      const [job] = pending.splice(idx, 1);
      if (!job) return null;
      const set = recordOf(valueAt(update, "$set"));
      const status = textOrUndefined(set.status) ?? job.status;
      return { ...job, lockedBy: textOrUndefined(set.lockedBy) ?? null, ...(status ? { status } : {}), lockedUntil: set.lockedUntil instanceof Date ? set.lockedUntil : null, leaseVersion: (job.leaseVersion ?? 0) + 1 };
    },
    find: (filter: unknown) => {
      finds.push(filter);
      return {
      sort: (_spec: unknown) => ({
        limit: (_count: number) => ({
          lean: async () => jobs.slice(0, 1)
        })
      })
    }; },
    deleteOne: async (filter: unknown) => { deleted.push(filter); return { deletedCount: 1 }; },
    updateOne: async (filter: unknown, update: unknown) => { updated.push({ filter, update }); return { matchedCount: 1, modifiedCount: 1 }; },
    distinct: async () => [],
    countDocuments: async () => {
      const terminal = new Set(updated
        .filter(u => {
          const status = valueAt(u.update, "$set", "status");
          return typeof status === "string" && ["delivered", "dead-lettered", "dropped"].includes(status);
        })
        .map(u => valueAt(u.filter, "_id")));
      return jobs.length - deleted.length - terminal.size;
    }
  };
  const sentModel: OutboxSentModelMock = {
    exists: async (filter: Record<string, unknown>) => (sentKeys.has(requiredText(filter.dedupeKey)) ? { _id: filter.dedupeKey } : null),
    updateOne: async (filter: Record<string, unknown>) => { sentKeys.add(requiredText(filter.dedupeKey)); return { upsertedCount: 1 }; }
  };
  const finalized = (): Array<{ id: unknown; status: string }> => updated
    .map(u => ({ u, status: valueAt(u.update, "$set", "status") }))
    .filter(x => typeof x.status === "string" && ["delivered", "dead-lettered", "dropped"].includes(x.status))
    .map(x => ({ id: valueAt(x.u.filter, "_id"), status: requiredText(x.status) }));
  return { model, sentModel, created, deleted, updated, claims, finds, sentKeys, finalized };
}

export function makeRuntime(jobs: OutboxJob[], initialSent: string[] = [], enforceUniqueDedupe = false) {
  const fake = makeFakeModel(jobs, initialSent, enforceUniqueDedupe);
  const runtime = createOutboxRuntime({
    NotificationOutboxModel: fake.model,
    NotificationOutboxSentModel: fake.sentModel,
    withMongoRetry: async <T>(fn: () => Promise<T>) => fn(),
    logger: () => undefined
  });
  return { runtime, ...fake };
}

function leaseFreeMatches(filter: { $or?: Array<{ lockedUntil: unknown }>; $and?: Array<{ $or?: Array<{ lockedUntil: unknown }> }> }, job: { lockedUntil?: Date | null }): boolean {
  if (filter && Array.isArray(filter.$and)) {
    const leaseClause = filter.$and.find(part => Array.isArray(part.$or) && part.$or.some(c => "lockedUntil" in c));
    if (leaseClause) return leaseFreeMatches(leaseClause, job);
  }
  if (!filter || !Array.isArray(filter.$or)) return true;
  return filter.$or.some(clause => {
    if (clause.lockedUntil === null) return job.lockedUntil == null;
    const lte = valueAt(clause.lockedUntil, "$lte");
    return lte instanceof Date ? Boolean(job.lockedUntil && job.lockedUntil <= lte) : false;
  });
}

export function makeSweepRuntime(job: OutboxJob & { lockedUntil?: Date | null }) {
  const deleted: unknown[] = [];
  const deadLettered: unknown[] = [];
  const model: OutboxModelMock = {
    create: async (doc: Record<string, unknown>) => doc,
    findOneAndUpdate: async () => null,
    find: (filter: { $or?: Array<{ lockedUntil: unknown }> }) => ({
      sort: () => ({ limit: () => ({ lean: async () => (leaseFreeMatches(filter, job) ? [job] : []) }) })
    }),
    deleteOne: async (filter: { _id?: unknown; $or?: Array<{ lockedUntil: unknown }> }) => {
      const ok = filter._id === job._id && leaseFreeMatches(filter, job);
      if (ok) deleted.push(filter);
      return { deletedCount: ok ? 1 : 0 };
    },
    updateOne: async () => ({ matchedCount: 1 }),
    distinct: async () => [],
    countDocuments: async () => 1
  };
  const sentModel: OutboxSentModelMock = { exists: async () => null, updateOne: async () => ({ upsertedCount: 1 }) };
  const runtime = createOutboxRuntime({
    NotificationOutboxModel: model,
    NotificationOutboxSentModel: sentModel,
    withMongoRetry: async <T>(fn: () => Promise<T>) => fn(),
    logger: () => undefined
  });
  return { runtime, deleted, deadLettered };
}

export function makeMetricsModel(jobs: OutboxJob[]): OutboxModelMock {
  return {
    create: async (doc: Record<string, unknown>) => doc,
    findOneAndUpdate: async () => null,
    find: (filter: { availableAt?: { $lte?: Date } }) => {
      const lte = filter?.availableAt?.$lte;
      const due = lte
        ? jobs.filter(j => j.availableAt && new Date(j.availableAt).getTime() <= lte.getTime())
        : jobs.slice();
      const sorted = due.slice().sort((a, b) => dueTime(a) - dueTime(b));
      return { sort: () => ({ limit: () => ({ lean: async () => sorted.slice(0, 1) }) }) };
    },
    deleteOne: async () => ({ deletedCount: 0 }),
    updateOne: async () => ({ matchedCount: 0 }),
    distinct: async () => [],
    countDocuments: async (filter?: { availableAt?: { $gt?: Date } }) => {
      const gt = filter?.availableAt?.$gt;
      if (gt) return jobs.filter(j => j.availableAt && new Date(j.availableAt).getTime() > gt.getTime()).length;
      return jobs.length;
    }
  } as OutboxModelMock;
}
