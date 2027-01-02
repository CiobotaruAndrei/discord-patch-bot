import { createOutboxRuntime } from "../features/notification-outbox/notificationOutbox.js";
import { outboxJobDoc } from "./outboxJobTestKit.js";
import { listOf } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";
import { requiredText } from "./requiredValues.js";

type OutboxRuntimeDeps = Parameters<typeof createOutboxRuntime>[0];
type OutboxModelMock = OutboxRuntimeDeps["NotificationOutboxModel"];
type OutboxSentModelMock = OutboxRuntimeDeps["NotificationOutboxSentModel"];

type OutboxJobDoc = ReturnType<typeof outboxJobDoc>;

export function makeStore() {
  const jobs: OutboxJobDoc[] = [];
  const sent = new Set<string>();
  let idCounter = 0;
  const TERMINAL = ["delivered", "dead-lettered", "dropped"];
  function activeJob(job: OutboxJobDoc): boolean {
    return !TERMINAL.includes(String(job.status ?? ""));
  }
  function available(job: OutboxJobDoc, now: Date): boolean {
    const availableOk = !job.availableAt || job.availableAt.getTime() <= now.getTime();
    const lockOk = !job.lockedUntil || job.lockedUntil.getTime() <= now.getTime();
    return activeJob(job) && availableOk && lockOk;
  }
  const model: OutboxModelMock = {
    create: async (doc: Record<string, unknown>) => {
      if (jobs.some(job => job.dedupeKey === doc.dedupeKey && !["dead-lettered", "dropped"].includes(requiredText(job.status)))) throw Object.assign(new Error("E11000"), { code: 11000 });
      if (jobs.some(job => listOf(job.announces).some(announcement => listOf(doc.announces).includes(announcement)))) throw Object.assign(new Error("E11000"), { code: 11000 });
      const job = outboxJobDoc(`job-${++idCounter}`, doc); jobs.push(job);
      return job;
    },
    findOneAndUpdate: async (filter: { availableAt?: { $lte?: Date } }, update: { $set?: Record<string, unknown>; $inc?: { deliveries?: number } }) => {
      const now = filter?.availableAt?.$lte ?? new Date();
      const job = jobs.find(j => available(j, now));
      if (!job) return null;
      if (update.$set) Object.assign(job, update.$set);
      if (update.$inc?.deliveries) job.deliveries = (job.deliveries || 0) + update.$inc.deliveries;
      return job;
    },
    find: () => ({ sort: () => ({ limit: () => ({ lean: async () => jobs.slice() }) }) }),
    deleteOne: async (filter: Record<string, unknown>) => { const i = jobs.findIndex(j => j._id === filter._id); if (i >= 0) jobs.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
    updateOne: async (filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $unset?: Record<string, string> }) => {
      const job = jobs.find(j => j._id === filter._id);
      if (job) {
        if (update.$set) Object.assign(job, update.$set);
        if (update.$unset) for (const key of Object.keys(update.$unset)) delete job[key];
      }
      return { matchedCount: job ? 1 : 0, modifiedCount: job ? 1 : 0 };
    },
    distinct: async (_field, filter) => {
      const asked = listOf(valueAt(filter, "announces", "$in"));
      return jobs.flatMap(job => listOf(job.announces)).filter(announcement => asked.includes(announcement));
    },
    countDocuments: async () => jobs.filter(activeJob).length
  };
  const sentModel: OutboxSentModelMock = {
    exists: async (filter: Record<string, unknown>) => (sent.has(requiredText(filter.dedupeKey)) ? { _id: filter.dedupeKey } : null),
    updateOne: async (filter: Record<string, unknown>) => { sent.add(requiredText(filter.dedupeKey)); return { upsertedCount: 1 }; }
  };
  return { model, sentModel, jobs, sent };
}
