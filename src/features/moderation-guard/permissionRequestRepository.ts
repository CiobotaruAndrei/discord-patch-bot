"use strict";

import type { CollectionCondition, CollectionDocument, CollectionFilter, CollectionProjection, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import { type FailureLog } from "../../shared/failureLog.js";
import { dateNow } from "../../shared/clock.js";
import { lookupApproval } from "./approvalLookup.js";
import { decodePermissionRequest } from "./permissionRequestDecoder.js";
import { createdDocument, updatedDocument } from "../../shared/persistenceOutcome.js";
import { BATCH_TARGET_PREFIX, batchCapacity, isBatchApproval, scopeMatchesApproval, stripInapplicableFields } from "./permissionRequestTypes.js";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type {
  PermissionRequestRecord,
  PermissionRequestScope,
  PermissionRequestStatus,
  PermissionRequestType
} from "./permissionRequestTypes.js";

const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const APPROVED_TTL_MS = 60 * 60 * 1000;
const CLOCK_DIFFERENCE_MS = 5_000;
export const DELIVERY_FAILED_REASON = "delivery-failed";
export const CLAIM_RECOVERY_MS = 60 * 1000;

let claimCounter = 0;

function claimSequence(): number {
  claimCounter += 1;
  return claimCounter;
}

export interface PermissionRequestModelLike {
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildPermissionRequests", Filter>, projection?: CollectionProjection<"guildPermissionRequests">) => {
    lean: () => Promise<Record<string, unknown> | null>;
  };
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildPermissionRequests", Filter>, projection?: CollectionProjection<"guildPermissionRequests">) => {
    sort: (spec: CollectionSort<"guildPermissionRequests">) => { limit: (count: number) => { lean: () => Promise<Array<Record<string, unknown>>> } };
  };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"guildPermissionRequests", Filter>,
    update: CollectionUpdate<"guildPermissionRequests", Update>,
    options?: Record<string, unknown>
  ) => Promise<WriteCounts | null | undefined>;
  updateMany: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"guildPermissionRequests", Filter>, update: CollectionUpdate<"guildPermissionRequests", Update>) => Promise<WriteCounts | null | undefined>;
}

function executorFilter(type: PermissionRequestType, actorId: string): CollectionCondition<"guildPermissionRequests"> {
  if (type === "bot-add") return { requesterId: actorId };
  return { $or: [{ requesterId: actorId }, { botId: actorId }, { approvedBotId: actorId }] };
}

function attemptByExecutor(
  record: PermissionRequestRecord,
  actorId: string,
  attempt: PermissionRequestScope
): PermissionRequestScope | null {
  if (record.type === "bot-add") return attempt;
  const executorBot = record.approvedBotId ?? record.botId ?? null;
  if ((executorBot ?? record.requesterId) !== actorId) return null;
  return executorBot ? { ...attempt, botId: executorBot } : attempt;
}

function asRecords(documents: Array<Record<string, unknown>>): PermissionRequestRecord[] {
  return documents.flatMap(document => decodePermissionRequest(document) ?? []);
}

interface CreatePermissionRequestInput extends PermissionRequestScope {
  requestId: string;
  guildId: string;
  type: PermissionRequestType;
  requesterId: string;
  reason: string;
  ttlMs?: number | undefined;
}

const RETURNED_APPROVAL = { $set: { status: "approved", usedAt: null, claimBatchId: null }, $unset: { spentOn: "" } };

export interface ApprovedChange {
  entryId: string | null;
  madeAt: number;
}

interface ConsumeOptions {
  batchId?: string | null;
  change?: ApprovedChange | null;
}

export interface ApprovalRestriction {
  target?: string;
  action?: string;
  amount?: number | null;
  permissions?: string[];
  botId?: string | null;
  ttlMs?: number;
}

export function createPermissionRequestRepository(model: PermissionRequestModelLike, failures: FailureLog) {
  async function expireStale(guildId: string, now: Date): Promise<void> {
    await model.updateMany(
      { guildId, claimBatchId: { $ne: null }, usedAt: { $lte: new Date(now.getTime() - CLAIM_RECOVERY_MS) } },
      RETURNED_APPROVAL
    );
    await model.updateMany(
      { guildId, status: { $in: ["pending", "approved"] }, expiresAt: { $lte: now } },
      { $set: { status: "expired" } }
    );
  }

  async function create(input: CreatePermissionRequestInput, now = dateNow()): Promise<PermissionRequestRecord | null> {
    await expireStale(input.guildId, now);
    const scope = stripInapplicableFields(input.type, input);
    const record: PermissionRequestRecord = {
      _id: input.requestId,
      guildId: input.guildId,
      type: input.type,
      requesterId: input.requesterId,
      reason: input.reason,
      status: "pending",
      requestedAt: now,
      expiresAt: new Date(now.getTime() + (input.ttlMs ?? PENDING_TTL_MS)),
      requestedTtlMs: input.ttlMs ?? null,
      ...scope
    };
    const result = await model.updateOne({ _id: record._id }, { $setOnInsert: record }, { upsert: true });
    return createdDocument(result) ? record : null;
  }

  async function read(guildId: string, requestId: string): Promise<PermissionRequestRecord | null> {
    return decodePermissionRequest(await model.findOne({ _id: requestId, guildId }).lean());
  }

  async function list(
    guildId: string,
    filters: { status?: PermissionRequestStatus; type?: PermissionRequestType },
    limit: number,
    now = dateNow()
  ): Promise<PermissionRequestRecord[]> {
    await expireStale(guildId, now);
    const filter: CollectionDocument<"guildPermissionRequests"> = { guildId };
    if (filters.status) filter.status = filters.status;
    if (filters.type) filter.type = filters.type;
    return asRecords(await model.find(filter).sort({ requestedAt: -1 }).limit(limit).lean());
  }

  async function resolve(
    guildId: string,
    requestId: string,
    decision: "approved" | "rejected",
    ownerId: string,
    restriction: ApprovalRestriction = {},
    now = dateNow()
  ): Promise<PermissionRequestRecord | null> {
    await expireStale(guildId, now);
    const requested = decision === "approved" ? await read(guildId, requestId) : null;
    const approvedTtlMs = restriction.ttlMs ?? requested?.requestedTtlMs ?? APPROVED_TTL_MS;
    const set: CollectionDocument<"guildPermissionRequests"> = {
      status: decision,
      ownerId,
      respondedAt: now,
      expiresAt: decision === "approved" ? new Date(now.getTime() + approvedTtlMs) : null
    };
    if (decision === "approved") {
      if (restriction.target !== undefined) set.approvedTarget = restriction.target;
      if (restriction.action !== undefined) set.approvedAction = restriction.action;
      if (restriction.amount !== undefined) set.approvedAmount = restriction.amount;
      if (restriction.permissions !== undefined) set.approvedPermissions = [...restriction.permissions];
      if (restriction.botId !== undefined) set.approvedBotId = restriction.botId;

      const target = (restriction.target ?? requested?.target) ?? "";
      if (target.startsWith(BATCH_TARGET_PREFIX)) {
        set.remainingAmount = restriction.amount ?? requested?.amount ?? 0;
      }
    }
    const result = await model.updateOne(
      { _id: requestId, guildId, status: "pending", expiresAt: { $gt: now } },
      { $set: set }
    );
    if (!updatedDocument(result)) return null;
    return read(guildId, requestId);
  }

  async function consume(
    guildId: string,
    type: PermissionRequestType,
    requesterId: string,
    attempt: PermissionRequestScope,
    now = dateNow(),
    { batchId = null, change = null }: ConsumeOptions = {}
  ): Promise<PermissionRequestRecord | null> {
    await expireStale(guildId, now);
    const spentOn = change?.entryId ?? `${guildId}:${now.getTime()}:${claimSequence()}`;
    const validAt = change && change.madeAt < now.getTime() ? new Date(change.madeAt) : now;
    const matching = async (filter: CollectionDocument<"guildPermissionRequests">): Promise<PermissionRequestRecord[]> => asRecords(await model
      .find({ guildId, type, ...filter, ...executorFilter(type, requesterId) })
      .sort({ respondedAt: 1 })
      .limit(20)
      .lean()).filter(candidate => {
      const executed = attemptByExecutor(candidate, requesterId, attempt);
      return executed !== null && scopeMatchesApproval(candidate, executed);
    });
    const [earlier] = change?.entryId ? await matching({ spentOn }) : [];
    if (earlier) {
      if (earlier.claimBatchId) await model.updateOne({ _id: earlier._id, guildId }, { $set: { claimBatchId: batchId } });
      return earlier;
    }
    const candidates = await matching({
      status: { $in: change ? ["approved", "expired"] : ["approved"] },
      expiresAt: { $gt: validAt },
      ...change ? { respondedAt: { $lte: new Date(validAt.getTime() + CLOCK_DIFFERENCE_MS) } } : {}
    });
    for (const candidate of candidates) {
      const usable = { _id: candidate._id, guildId, status: candidate.status, expiresAt: { $gt: validAt } };

      if (isBatchApproval(candidate)) {
        const claimed = await model.updateOne(
          { ...usable, remainingAmount: { $gt: 0 }, spentOn: { $ne: spentOn } },
          { $inc: { remainingAmount: -1 }, $push: { spentOn } }
        );
        if (!updatedDocument(claimed) && !await alreadySpent(guildId, candidate._id, spentOn)) continue;

        await model.updateOne(
          { _id: candidate._id, guildId, status: candidate.status, remainingAmount: 0 },
          { $set: { status: "used", usedAt: now, claimBatchId: batchId ?? null } }
        );

        const record = await read(guildId, candidate._id);
        return record ?? { ...candidate, remainingAmount: Math.max(0, batchCapacity(candidate) - 1) };
      }

      const claimed = await model.updateOne(
        usable,
        { $set: { status: "used", usedAt: now, claimBatchId: batchId ?? null, spentOn: [spentOn] } }
      );
      if (updatedDocument(claimed) || await alreadySpent(guildId, candidate._id, spentOn)) return { ...candidate, status: "used", usedAt: now };
    }
    return null;
  }

  async function alreadySpent(guildId: string, requestId: string, spentOn: string): Promise<boolean> {
    return asRecords(await model.find({ _id: requestId, guildId, spentOn }).sort({ respondedAt: 1 }).limit(1).lean()).length > 0;
  }

  async function spentOn(guildId: string, entryId: string): Promise<PermissionRequestRecord | null> {
    const [approval] = asRecords(await model.find({ guildId, spentOn: entryId }).sort({ respondedAt: 1 }).limit(1).lean());
    return approval ?? null;
  }

  async function consumeAll(
    guildId: string,
    type: PermissionRequestType,
    requesterId: string,
    attempts: readonly PermissionRequestScope[],
    now = dateNow(),
    change: ApprovedChange | null = null
  ): Promise<PermissionRequestRecord[] | null> {
    const batchId = `${guildId}:${now.getTime()}:${claimSequence()}`;
    const claimed: PermissionRequestRecord[] = [];
    for (const attempt of attempts) {
      const lookup = await lookupApproval(() => consume(guildId, type, requesterId, attempt, now, { batchId, change }), failures.instead("consume", null, guildId));
      if (!lookup.approval) {
        await releaseBatch(guildId, batchId).catch(failures.instead("releaseBatch", null, guildId));
        if (!lookup.readable) throw new Error("Aprobarile nu au putut fi citite complet; niciuna nu a fost consumata.");
        return null;
      }
      claimed.push(lookup.approval);
    }
    if (claimed.every(({ claimBatchId, status, usedAt }) => status === "used" && !claimBatchId && usedAt?.getTime() !== now.getTime())) return claimed;
    const committed = await commitBatch(guildId, batchId, claimed).catch(async (error: unknown) => {
      await releaseBatch(guildId, batchId).catch(failures.instead("releaseBatch", null, guildId));
      throw error;
    });
    if (!committed) {
      await releaseBatch(guildId, batchId).catch(failures.instead("releaseBatch", null, guildId));
      return null;
    }
    return claimed;
  }

  async function commitBatch(guildId: string, batchId: string, claimed: readonly PermissionRequestRecord[]): Promise<boolean> {
    const committed = updatedDocument(await model.updateMany(
      { guildId, claimBatchId: batchId },
      { $set: { claimBatchId: null } }
    ));
    if (committed) return true;
    const kept = await Promise.all(claimed.map(({ _id }) => read(guildId, _id)));
    return kept.every(record => record?.status === "used" && !record.claimBatchId);
  }

  async function releaseBatch(guildId: string, batchId: string): Promise<void> {
    await model.updateMany(
      { guildId, claimBatchId: batchId },
      RETURNED_APPROVAL
    );
  }

  async function cancelUndelivered(guildId: string, requestId: string, now = dateNow()): Promise<boolean> {
    const result = await model.updateOne(
      { _id: requestId, guildId, status: "pending" },
      { $set: { status: "cancelled", cancelReason: DELIVERY_FAILED_REASON, respondedAt: now, expiresAt: null } }
    );
    return updatedDocument(result);
  }

  async function cancelTypes(guildId: string, types: readonly PermissionRequestType[]): Promise<void> {
    await model.updateMany(
      { guildId, type: { $in: [...types] }, status: { $in: ["pending", "approved"] } },
      { $set: { status: "cancelled" } }
    );
  }

  async function countActive(guildId: string, now = dateNow()): Promise<number> {
    await expireStale(guildId, now);
    const active = asRecords(await model
      .find({ guildId, status: { $in: ["pending", "approved"] }, expiresAt: { $gt: now } })
      .sort({ requestedAt: -1 })
      .limit(1000)
      .lean());
    return active.length;
  }

  return { create, read, list, resolve, consume, spentOn, consumeAll, cancelUndelivered, cancelTypes, countActive, expireStale };
}

export type PermissionRequestRepository = ReturnType<typeof createPermissionRequestRepository>;
