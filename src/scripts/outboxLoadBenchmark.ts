import { requiredId } from "../shared/knownIds.js";
import { pathToFileURL as __pathToFileURL } from "node:url";

import { createOutboxRuntime, DeliverResult } from "../features/notification-outbox/notificationOutbox.js";
import { strictEnvInt } from "./benchmarkEnv.js";

import mongoose from "mongoose";
import attachMongoModels from "../infra/mongo/models.js";
import { createGuildSettingsEventBus } from "../infra/mongo/guildSettingsEventBus.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-bench";

type OutboxRuntimeModels = Parameters<typeof createOutboxRuntime>[0];

export interface OutboxLoadModels {
  outboxModel: OutboxRuntimeModels["NotificationOutboxModel"] & {
    insertMany: (docs: Record<string, unknown>[]) => Promise<unknown>;
    deleteMany: (filter: Record<string, unknown>) => Promise<unknown>;
  };
  sentModel: OutboxRuntimeModels["NotificationOutboxSentModel"] & {
    deleteMany: (filter: Record<string, unknown>) => Promise<unknown>;
  };
}

export interface OutboxLoadResult {
  jobs: number;
  totalMs: number;
  msPerJob: number;
  jobsPerSec: number;
  delivered: number;
}

export interface OutboxPhaseBreakdown {
  jobs: number;
  claimMsPerJob: number;
  dedupeMsPerJob: number;
  markSentMsPerJob: number;
  deleteMsPerJob: number;
  mongoMsPerJob: number;
}

export async function runOutboxPhaseBreakdown(models: OutboxLoadModels, jobs: number, marker: string): Promise<OutboxPhaseBreakdown> {
  const past = new Date(Date.now() - 1000);
  const docs: Record<string, unknown>[] = [];
  for (let i = 0; i < jobs; i++) {
    docs.push({ guildId: marker, channelId: "c1", kind: "update", payload: { i }, attempts: 0, dedupeKey: `${marker}-${i}`, createdAt: past, availableAt: past });
  }
  await models.outboxModel.insertMany(docs);
  const elapsedMs = (from: bigint) => Number(process.hrtime.bigint() - from) / 1e6;

  const claimed: Array<{ _id: unknown; dedupeKey: string }> = [];
  let phaseStart = process.hrtime.bigint();
  for (let i = 0; i < jobs; i++) {
    const now = new Date();
    const job = await models.outboxModel.findOneAndUpdate(
      { guildId: marker, availableAt: { $lte: now }, $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: null }, { lockedUntil: { $lte: now } }] },
      { $set: { lockedUntil: new Date(Date.now() + 60_000), lockedBy: marker }, $inc: { deliveries: 1 } },
      { sort: { availableAt: 1 }, returnDocument: "after" }
    );
    if (job) claimed.push({ _id: job._id, dedupeKey: requiredId(job.dedupeKey, "job.dedupeKey") });
  }
  const claimMs = elapsedMs(phaseStart);

  phaseStart = process.hrtime.bigint();
  for (const job of claimed) await models.sentModel.exists({ dedupeKey: job.dedupeKey });
  const dedupeMs = elapsedMs(phaseStart);

  phaseStart = process.hrtime.bigint();
  for (const job of claimed) {
    await models.sentModel.updateOne({ dedupeKey: job.dedupeKey }, { $setOnInsert: { dedupeKey: job.dedupeKey, sentAt: new Date() } }, { upsert: true });
  }
  const markSentMs = elapsedMs(phaseStart);

  phaseStart = process.hrtime.bigint();
  for (const job of claimed) await models.outboxModel.deleteOne({ _id: job._id });
  const deleteMs = elapsedMs(phaseStart);

  const n = jobs > 0 ? jobs : 1;
  return {
    jobs,
    claimMsPerJob: claimMs / n,
    dedupeMsPerJob: dedupeMs / n,
    markSentMsPerJob: markSentMs / n,
    deleteMsPerJob: deleteMs / n,
    mongoMsPerJob: (claimMs + dedupeMs + markSentMs + deleteMs) / n
  };
}

export async function runOutboxLoad(models: OutboxLoadModels, jobs: number, marker: string): Promise<OutboxLoadResult> {
  const past = new Date(Date.now() - 1000);
  const docs: Record<string, unknown>[] = [];
  for (let i = 0; i < jobs; i++) {
    docs.push({ guildId: marker, channelId: "c1", kind: "update", payload: { i }, attempts: 0, dedupeKey: `${marker}-${i}`, createdAt: past, availableAt: past });
  }
  await models.outboxModel.insertMany(docs);
  const runtime = createOutboxRuntime({
    NotificationOutboxModel: models.outboxModel,
    NotificationOutboxSentModel: models.sentModel,
    withMongoRetry: async <T>(fn: () => Promise<T>) => fn(),
    logger: () => undefined
  });
  let delivered = 0;
  const start = process.hrtime.bigint();
  await runtime.drainOutbox({
    deliver: async (): Promise<DeliverResult> => { delivered++; return { ok: true }; },
    recordDeadLetter: async () => undefined,
    isStillSubscribed: async () => true,
    maxAttempts: 5, backoffMs: 1000, limit: jobs
  });
  const totalMs = Number(process.hrtime.bigint() - start) / 1e6;
  return { jobs, totalMs, msPerJob: totalMs / jobs, jobsPerSec: jobs / (totalMs / 1000), delivered };
}

async function main(): Promise<void> {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000 });
  } catch {
    console.log("MongoDB indisponibil; seteaza MONGO_URI catre un Mongo pornit pentru load test.");
    return;
  }
  const built = attachMongoModels.buildFrom({
    mongoose,
    SUPPORTED_CURRENCIES: {
      USD: { cc: "US", symbol: "$", placement: "prefix" },
      EUR: { cc: "DE", symbol: "EUR", placement: "prefix" },
      GBP: { cc: "GB", symbol: "GBP", placement: "prefix" },
      RON: { cc: "RO", symbol: " lei", placement: "suffix" }
    },
    DEFAULT_CURRENCY: "USD",
    ONE_DAY_MS: 86_400_000,
    guildSettingsBus: createGuildSettingsEventBus(),
    env: {
      GUILD_SEEN_DISCOUNT_TTL_DAYS: 60,
      GUILD_AUDIT_LOG_TTL_DAYS: 180,
      NOTIFICATION_OUTBOX_SENT_TTL_HOURS: 24,
    }
  });
  const models: OutboxLoadModels = {
    outboxModel: built.NotificationOutboxModel,
    sentModel: built.NotificationOutboxSentModel
  };
  const sizes = (process.env.OUTBOX_BENCH_SIZES || "1000,5000,10000").split(",").map(s => Number(s.trim())).filter(n => n > 0);
  const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
  console.log("Outbox load benchmark (drain job-by-job pe Mongo real):");
  for (const jobs of sizes) {
    const marker = `bench-${Date.now()}-${jobs}`;
    try {
      const r = await runOutboxLoad(models, jobs, marker);
      console.log(`- ${fmt(jobs)} joburi: ${r.totalMs.toFixed(0)}ms total, ${r.msPerJob.toFixed(2)}ms/job, ${fmt(r.jobsPerSec)} joburi/s, livrate ${r.delivered}`);
    } finally {
      await models.outboxModel.deleteMany({ guildId: marker }).catch(() => undefined);
      await models.sentModel.deleteMany({ dedupeKey: { $regex: `^${marker}-` } }).catch(() => undefined);
    }
  }
  const breakdownJobs = strictEnvInt("OUTBOX_BENCH_BREAKDOWN", 2000);
  const breakdownMarker = `bench-phase-${Date.now()}`;
  try {
    const b = await runOutboxPhaseBreakdown(models, breakdownJobs, breakdownMarker);
    const typicalSendMs = strictEnvInt("OUTBOX_BENCH_SEND_MS", 100);
    const mongoFraction = (b.mongoMsPerJob / (b.mongoMsPerJob + typicalSendMs)) * 100;
    console.log(`\nDescompunere pe faze (${fmt(breakdownJobs)} joburi, Mongo real, deliver mock):`);
    console.log(`- claim (findOneAndUpdate): ${b.claimMsPerJob.toFixed(3)}ms/job`);
    console.log(`- dedupe-check (exists):    ${b.dedupeMsPerJob.toFixed(3)}ms/job`);
    console.log(`- markSent (updateOne):     ${b.markSentMsPerJob.toFixed(3)}ms/job`);
    console.log(`- delete (deleteOne):       ${b.deleteMsPerJob.toFixed(3)}ms/job`);
    console.log(`- TOTAL Mongo:              ${b.mongoMsPerJob.toFixed(3)}ms/job`);
    console.log(`- vs trimitere Discord tipica ~${typicalSendMs}ms/job -> Mongo = ${mongoFraction.toFixed(1)}% din timpul real per job`);
  } finally {
    await models.outboxModel.deleteMany({ guildId: breakdownMarker }).catch(() => undefined);
    await models.sentModel.deleteMany({ dedupeKey: { $regex: `^${breakdownMarker}-` } }).catch(() => undefined);
  }
  await mongoose.disconnect();
}

if (process.argv[1] !== undefined && __pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(err => { console.error(err); process.exit(1); });
}

export {};
