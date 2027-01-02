"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
type MongoFilter = Record<string, unknown>;
type MongoUpdate = Record<string, unknown>;
type MongoQueryOptions = Record<string, unknown>;

import { isRecord } from "../../shared/unknownValues.js";
import type { OUTBOX_KINDS, PERSONAL_ALERT_KIND } from "../../shared/notificationKinds.js";

export type OutboxKind = (typeof OUTBOX_KINDS)[number];

interface OutboxJobBase {
  _id?: unknown;
  guildId: string;
  channelId: string;
  payload: unknown;
  attempts: number;
  deliveries?: number;
  dedupeKey?: string;
  itemKey?: string;
  manual?: boolean;
  createdAt?: Date;
  availableAt?: Date;
  lockedBy?: string | null;
  lockedUntil?: Date | null;
  status?: string;
  deliveryAcceptedAt?: Date | null;
  leaseVersion?: number;
}

export interface OutboxLeaseToken {
  _id?: unknown;
  lockedBy?: string | null;
  leaseVersion?: number;
}

interface UpdateOutboxJob extends OutboxJobBase { kind: "update" }
interface DiscountOutboxJob extends OutboxJobBase { kind: "discount" }
interface YouTubeOutboxJob extends OutboxJobBase { kind: "youtube" }
interface FutureReleaseOutboxJob extends OutboxJobBase { kind: "future-release" }
interface DlcOutboxJob extends OutboxJobBase { kind: "dlc" }
interface DigestOutboxJob extends OutboxJobBase { kind: "digest" }
interface PersonalAlertOutboxJob extends OutboxJobBase { kind: typeof PERSONAL_ALERT_KIND }

export type OutboxJob = UpdateOutboxJob | DiscountOutboxJob | YouTubeOutboxJob | FutureReleaseOutboxJob | DlcOutboxJob | DigestOutboxJob | PersonalAlertOutboxJob;
export interface OutboxMessagePayload {
  content?: string;
  embeds?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export function isDeliverableOutboxPayload(payload: unknown): boolean {
  return isRecord(payload);
}

export interface OutboxModelLike {
  create: (doc: Record<string, unknown>) => Promise<unknown>;
  distinct: (field: string, filter: MongoFilter) => PromiseLike<unknown[]>;
  find: (filter: MongoFilter) => { sort: (spec: Record<string, 1 | -1>) => { limit: (count: number) => { lean: () => Promise<OutboxJob[]> } } };
  findOneAndUpdate: (filter: MongoFilter, update: MongoUpdate, opts?: MongoQueryOptions) => Promise<OutboxJob | null>;
  deleteOne: (filter: MongoFilter) => Promise<{ deletedCount?: number }>;
  updateOne: (filter: MongoFilter, update: MongoUpdate) => Promise<{ modifiedCount?: number; matchedCount?: number }>;
  countDocuments: (filter?: MongoFilter) => Promise<number>;
}

export interface OutboxSentModelLike {
  exists: (filter: MongoFilter) => Promise<unknown>;
  updateOne: (filter: MongoFilter, update: MongoUpdate, opts?: MongoQueryOptions) => Promise<unknown>;
}

type WithMongoRetry = <T>(fn: () => Promise<T>, opts?: { label?: string; retries?: number }) => Promise<T>;

export interface OutboxRuntimeDeps {
  NotificationOutboxModel: OutboxModelLike;
  NotificationOutboxSentModel: OutboxSentModelLike;
  withMongoRetry: WithMongoRetry;
  logger: LoggerFunction;
}

export type DeliverResult =
  | { ok: true; recoveryFetched?: boolean; recoveryDuplicate?: boolean; recoveryFailed?: boolean; recoveryMarkerMissing?: boolean }
  | { ok: false; permanent: boolean; rejected?: boolean; recoveryFailed?: boolean };

export interface DrainOutboxOptions {
  deliver: (job: OutboxJob) => Promise<DeliverResult>;
  isStillSubscribed: (job: OutboxJob) => Promise<boolean>;
  recordDeadLetter: (job: OutboxJob, reason: string) => Promise<void>;
  onDelivered?: (job: OutboxJob) => Promise<void>;
  maxAttempts: number;
  backoffMs: number;
  limit: number;
  channelConcurrency?: number;
  leaseMs?: number;
  workerId?: string;
  now?: Date;
  maxAgeMs?: number;
  shouldAbort?: (() => boolean) | undefined;
}

export interface DrainOutboxResult {
  sent: number;
  deadLettered: number;
  retried: number;
  expired: number;
  total: number;
  queued: number;
  deliveryMsTotal: number;
  oldestJobAgeMs: number;
  futureScheduledCount: number;
  recoveryDuplicates: number;
  recoveryFetches: number;
  recoveryFailures: number;
  recoveryMarkerMissing: number;
  markSentFailures: number;
  deleteFailures: number;
  deadLetterFailures: number;
  droppedUnsubscribed: number;
  leaseLost: number;
  resumedFinalizations: number;
}

export interface EnqueueOutboxJobInput {
  guildId: string;
  channelId: string;
  kind: OutboxKind;
  payload: OutboxMessagePayload;
  itemKey?: string | undefined;
  announces?: readonly string[] | undefined;
  manual?: boolean | undefined;
  availableAt?: Date | undefined;
}

export type EnqueueOutcome = "queued" | "already-sent";

export interface OutboxRuntime {
  enqueueOutbox: (job: EnqueueOutboxJobInput) => Promise<EnqueueOutcome>;
  queuedAnnouncements: (guildId: string, announces: readonly string[]) => Promise<ReadonlySet<string>>;
  drainOutbox: (options: DrainOutboxOptions) => Promise<DrainOutboxResult>;
}
