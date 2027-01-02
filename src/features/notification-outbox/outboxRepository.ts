"use strict";

import type { CollectionCondition, CollectionDocument, CollectionFilter } from "../../shared/collectionQueries.js";
import { requiredId } from "../../shared/knownIds.js";
import { createFailureLog } from "../../shared/failureLog.js";
import { dateNow } from "../../shared/clock.js";
import { isDuplicateKeyError } from "../../shared/errors.js";
import type { EnqueueOutboxJobInput, EnqueueOutcome, OutboxJob, OutboxLeaseToken, OutboxRuntimeDeps } from "../notification-delivery/outboxTypes.js";
import { modifiedDocuments } from "../../shared/persistenceOutcome.js";

function announcementKey(guildId: string, announcement: string): string {
  return `${guildId}|${announcement}`;
}

const ACTIVE_STATUS_FILTER = { $or: [{ status: { $in: ["queued", "leased", "delivered-pending"] } }, { status: { $exists: false } }] };

export function countGuildQueuedJobs(
  model: { countDocuments: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"notificationOutbox", Filter>) => PromiseLike<number> },
  guildId: string
): PromiseLike<number> {
  return model.countDocuments({ guildId, ...ACTIVE_STATUS_FILTER });
}

export const DELAYED_JOB_MINUTES = 10;

export function countGuildDelayedJobs(
  model: { countDocuments: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"notificationOutbox", Filter>) => PromiseLike<number> },
  guildId: string,
  now: number
): PromiseLike<number> {
  const dueBefore = new Date(now - DELAYED_JOB_MINUTES * 60_000);
  return model.countDocuments({
    guildId,
    $and: [ACTIVE_STATUS_FILTER, { $or: [{ attempts: { $gt: 0 } }, { availableAt: { $lte: dueBefore } }] }]
  });
}

export function createOutboxRepository({ NotificationOutboxModel, NotificationOutboxSentModel, withMongoRetry, logger }: OutboxRuntimeDeps) {
  const failures = createFailureLog(logger, "OUTBOX");

  async function alreadySent(dedupeKey: string): Promise<boolean> {
    return Boolean(await NotificationOutboxSentModel.exists({ dedupeKey }));
  }

  async function queuedAnnouncements(guildId: string, announces: readonly string[]): Promise<ReadonlySet<string>> {
    if (!announces.length) return new Set();
    const byKey = new Map(announces.map(announcement => [announcementKey(guildId, announcement), announcement]));
    const found = await NotificationOutboxModel.distinct("announces", { announces: { $in: [...byKey.keys()] } });
    return new Set(found.flatMap(key => byKey.get(requiredId(key, "announces")) ?? []));
  }

  async function insertJob(job: EnqueueOutboxJobInput, dedupeKey: string, at: Date): Promise<EnqueueOutcome> {
    try {
      await NotificationOutboxModel.create({
        guildId: job.guildId,
        channelId: job.channelId,
        kind: job.kind,
        payload: job.payload,
        attempts: 0,
        dedupeKey,
        ...(job.itemKey ? { itemKey: job.itemKey } : {}),
        ...(job.announces?.length ? { announces: job.announces.map(announcement => announcementKey(job.guildId, announcement)) } : {}),
        manual: job.manual === true,
        createdAt: at,
        availableAt: job.availableAt && job.availableAt.getTime() > at.getTime() ? job.availableAt : at
      });
      return "queued";
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
      const announces = job.announces ?? [];
      const queued = await queuedAnnouncements(job.guildId, announces);
      if (announces.some(announcement => !queued.has(announcement))) throw err;
      return "queued";
    }
  }

  async function markSent(dedupeKey: string | undefined): Promise<boolean> {
    if (!dedupeKey) return true;
    try {
      await withMongoRetry(
        () => NotificationOutboxSentModel.updateOne(
          { dedupeKey },
          { $setOnInsert: { dedupeKey, sentAt: dateNow() } },
          { upsert: true }
        ),
        { label: "outboxMarkSent" }
      );
      return true;
    } catch (error: unknown) {
      failures.note("markSent", error);
      return false;
    }
  }

  const EXPIRABLE_STATUS_FILTER = { $or: [{ status: { $in: ["queued", "leased"] } }, { status: { $exists: false } }] };
  const UNACCEPTED_DELIVERY_FILTER = { $or: [{ deliveryAcceptedAt: { $exists: false } }, { deliveryAcceptedAt: null }] };

  async function claimNextJob(now: Date, leaseMs: number, workerId: string, busyChannelIds: readonly string[] = []): Promise<OutboxJob | null> {
    const channelFilter = busyChannelIds.length > 0 ? { channelId: { $nin: [...busyChannelIds] } } : {};
    const leaseFree = { $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: null }, { lockedUntil: { $lte: now } }] };
    const nextLeaseUntil = new Date(now.getTime() + leaseMs);

    const deliveredPending = await NotificationOutboxModel.findOneAndUpdate(
      {
        availableAt: { $lte: now },
        ...channelFilter,
        $and: [{ status: "delivered-pending" }, leaseFree]
      },
      {
        $set: { lockedUntil: nextLeaseUntil, lockedBy: workerId, status: "delivered-pending", statusChangedAt: now },
        $inc: { deliveries: 1, leaseVersion: 1 }
      },
      { sort: { availableAt: 1 }, returnDocument: "after" }
    );
    if (deliveredPending) return deliveredPending;

    return NotificationOutboxModel.findOneAndUpdate(
      {
        availableAt: { $lte: now },
        ...channelFilter,
        $and: [EXPIRABLE_STATUS_FILTER, leaseFree]
      },
      {
        $set: { lockedUntil: nextLeaseUntil, lockedBy: workerId, status: "leased", statusChangedAt: now },
        $inc: { deliveries: 1, leaseVersion: 1 }
      },
      { sort: { status: 1, availableAt: 1 }, returnDocument: "after" }
    );
  }

  function leaseGuard(lease: OutboxLeaseToken): CollectionDocument<"notificationOutbox"> {
    const filter: CollectionDocument<"notificationOutbox"> = { _id: lease._id };
    if (lease.lockedBy !== undefined && lease.lockedBy !== null) filter.lockedBy = lease.lockedBy;
    if (lease.leaseVersion !== undefined) filter.leaseVersion = lease.leaseVersion;
    return filter;
  }

  async function finalizeJob(lease: OutboxLeaseToken, status: "delivered" | "dead-lettered" | "dropped", now: Date): Promise<number> {
    const res = await NotificationOutboxModel.updateOne(
      leaseGuard(lease),
      {
        $set: { status, statusChangedAt: now },
        $unset: { lockedUntil: "", lockedBy: "" }
      }
    );
    return modifiedDocuments(res);
  }

  async function markDeliveryAccepted(lease: OutboxLeaseToken, now: Date): Promise<number> {
    const res = await NotificationOutboxModel.updateOne(
      leaseGuard(lease),
      { $set: { status: "delivered-pending", deliveryAcceptedAt: now, statusChangedAt: now } }
    );
    return modifiedDocuments(res);
  }

  async function scheduleRetry(lease: OutboxLeaseToken, attempts: number, availableAt: Date): Promise<number> {
    const res = await NotificationOutboxModel.updateOne(
      leaseGuard(lease),
      {
        $set: { attempts, availableAt, status: "queued", statusChangedAt: dateNow() },
        $unset: { lockedUntil: "", lockedBy: "" }
      }
    );
    return modifiedDocuments(res);
  }

  async function oldestJobAgeMs(now: Date): Promise<number> {
    const rows = await NotificationOutboxModel.find({ availableAt: { $lte: now }, ...ACTIVE_STATUS_FILTER }).sort({ availableAt: 1 }).limit(1).lean().catch(failures.instead<OutboxJob[]>("oldestJobAgeMs", []));
    const oldest = Array.isArray(rows) ? rows[0] : undefined;
    const stamp = oldest?.availableAt ?? oldest?.createdAt;
    if (!stamp) return 0;
    return Math.max(0, now.getTime() - new Date(stamp).getTime());
  }

  async function futureScheduledCount(now: Date): Promise<number> {
    return NotificationOutboxModel.countDocuments({ availableAt: { $gt: now }, ...ACTIVE_STATUS_FILTER }).catch(failures.instead("futureScheduledCount", 0));
  }

  async function countQueued(): Promise<number> {
    return NotificationOutboxModel.countDocuments(ACTIVE_STATUS_FILTER).catch(failures.instead("countQueued", 0));
  }

  function leaseFreeFilter(sweepNow: Date): CollectionCondition<"notificationOutbox"> {
    return { $or: [{ lockedUntil: null }, { lockedUntil: { $lte: sweepNow } }] };
  }

  async function findStaleJobs(cutoff: Date, sweepNow: Date, limit: number): Promise<OutboxJob[]> {
    const staleJobs = await NotificationOutboxModel.find({
      createdAt: { $lte: cutoff },
      $and: [EXPIRABLE_STATUS_FILTER, leaseFreeFilter(sweepNow), UNACCEPTED_DELIVERY_FILTER]
    })
      .sort({ createdAt: 1 }).limit(limit).lean().catch(failures.instead<OutboxJob[]>("findStaleJobs", []));
    return Array.isArray(staleJobs) ? staleJobs : [];
  }

  async function deleteStaleJobIfLeaseFree(id: unknown, sweepNow: Date): Promise<number> {
    const del = await NotificationOutboxModel.deleteOne({
      _id: id,
      $and: [EXPIRABLE_STATUS_FILTER, leaseFreeFilter(sweepNow), UNACCEPTED_DELIVERY_FILTER]
    });
    return (del as { deletedCount?: number })?.deletedCount ?? 0;
  }

  return {
    alreadySent,
    queuedAnnouncements,
    insertJob,
    markSent,
    claimNextJob,
    finalizeJob,
    markDeliveryAccepted,
    scheduleRetry,
    oldestJobAgeMs,
    futureScheduledCount,
    countQueued,
    findStaleJobs,
    deleteStaleJobIfLeaseFree
  };
}
