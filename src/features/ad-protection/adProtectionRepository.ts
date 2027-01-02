"use strict";

import type { CollectionName } from "../../shared/collectionFields.js";
import type { CollectionFilter, CollectionProjection, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import { dateNow } from "../../shared/clock.js";
import { decodeAdAttempt, decodeAdRequest } from "./adRecordDecoders.js";
import { createdDocument, updatedDocument } from "../../shared/persistenceOutcome.js";
import { AD_STRIKE_LIMIT, scopeMatchesAdApproval, strikeOutcome } from "./adRequestTypes.js";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { AdAttemptRecord, AdRequestRecord, AdRequestStatus, StrikeOutcome } from "./adRequestTypes.js";

const AD_PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const AD_APPROVED_TTL_MS = 60 * 60 * 1000;
const HISTORY_LIMIT = 50;

interface AdRecordModel<Name extends CollectionName> {
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<Name, Filter>, projection?: CollectionProjection<Name>) => {
    lean: () => Promise<Record<string, unknown> | null>;
  };
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<Name, Filter>, projection?: CollectionProjection<Name>) => {
    sort: (spec: CollectionSort<Name>) => { limit: (count: number) => { lean: () => Promise<Array<Record<string, unknown>>> } };
  };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<Name, Filter>,
    update: CollectionUpdate<Name, Update>,
    options?: Record<string, unknown>
  ) => Promise<WriteCounts | null | undefined>;
  updateMany: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<Name, Filter>, update: CollectionUpdate<Name, Update>) => Promise<unknown>;
}

export type AdRequestModelLike = AdRecordModel<"guildAdRequests">;
export type AdAttemptModelLike = AdRecordModel<"guildAdAttempts">;

interface CreateAdRequestInput {
  requestId: string;
  guildId: string;
  requesterId: string;
  adText: string;
  fingerprint: string;
  link: string | null;
  invite: string | null;
  attachmentUrl: string | null;
  target: string | null;
  ttlMs?: number;
}

export function createAdProtectionRepository(requests: AdRequestModelLike, attempts: AdAttemptModelLike) {
  async function expireStale(guildId: string, now: Date): Promise<void> {
    await requests.updateMany(
      { guildId, status: { $in: ["pending", "approved"] }, expiresAt: { $lte: now } },
      { $set: { status: "expired" } }
    );
  }

  async function createRequest(input: CreateAdRequestInput, now = dateNow()): Promise<AdRequestRecord | null> {
    await expireStale(input.guildId, now);
    const record: AdRequestRecord = {
      _id: input.requestId,
      guildId: input.guildId,
      requesterId: input.requesterId,
      adText: input.adText,
      fingerprint: input.fingerprint,
      link: input.link,
      invite: input.invite,
      attachmentUrl: input.attachmentUrl,
      target: input.target,
      status: "pending",
      ownerId: null,
      requestedAt: now,
      respondedAt: null,
      usedAt: null,
      expiresAt: new Date(now.getTime() + (input.ttlMs ?? AD_PENDING_TTL_MS))
    };
    const result = await requests.updateOne({ _id: record._id }, { $setOnInsert: record }, { upsert: true });
    return createdDocument(result) ? record : null;
  }

  async function readRequest(guildId: string, requestId: string): Promise<AdRequestRecord | null> {
    return decodeAdRequest(await requests.findOne({ _id: requestId, guildId }).lean());
  }

  async function listRequests(guildId: string, limit = 50, now = dateNow()): Promise<AdRequestRecord[]> {
    await expireStale(guildId, now);
    const documents = await requests.find({ guildId }).sort({ requestedAt: -1 }).limit(limit).lean();
    return documents.flatMap(document => decodeAdRequest(document) ?? []);
  }

  async function resolveRequest(
    guildId: string,
    requestId: string,
    decision: Extract<AdRequestStatus, "approved" | "rejected">,
    ownerId: string,
    now = dateNow()
  ): Promise<AdRequestRecord | null> {
    await expireStale(guildId, now);
    const result = await requests.updateOne(
      { _id: requestId, guildId, status: "pending", expiresAt: { $gt: now } },
      {
        $set: {
          status: decision,
          ownerId,
          respondedAt: now,
          expiresAt: decision === "approved" ? new Date(now.getTime() + AD_APPROVED_TTL_MS) : null
        }
      }
    );
    if (!updatedDocument(result)) return null;
    return readRequest(guildId, requestId);
  }

  async function consumeApproval(
    guildId: string,
    requesterId: string,
    fingerprint: string,
    now = dateNow()
  ): Promise<AdRequestRecord | null> {
    await expireStale(guildId, now);
    const candidates = await requests
      .find({ guildId, requesterId, status: "approved", expiresAt: { $gt: now } })
      .sort({ respondedAt: 1 })
      .limit(20)
      .lean();

    for (const document of candidates) {
      const candidate = decodeAdRequest(document);
      if (!candidate || !scopeMatchesAdApproval(candidate, fingerprint, requesterId)) continue;
      const claimed = await requests.updateOne(
        { _id: candidate._id, guildId, status: "approved", expiresAt: { $gt: now } },
        { $set: { status: "used", usedAt: now } }
      );
      if (updatedDocument(claimed)) return { ...candidate, status: "used", usedAt: now };
    }
    return null;
  }

  async function cancelRequest(guildId: string, requestId: string): Promise<boolean> {
    const result = await requests.updateOne(
      { _id: requestId, guildId, status: "pending" },
      { $set: { status: "cancelled" } }
    );
    return updatedDocument(result);
  }

  async function cancelActiveRequests(guildId: string): Promise<void> {
    await requests.updateMany(
      { guildId, status: { $in: ["pending", "approved"] } },
      { $set: { status: "cancelled" } }
    );
  }

  async function readAttempts(guildId: string, userId: string): Promise<AdAttemptRecord | null> {
    return decodeAdAttempt(await attempts.findOne({ _id: `${guildId}:${userId}` }).lean());
  }

  async function listAttempts(guildId: string, limit = 200): Promise<AdAttemptRecord[]> {
    const documents = await attempts.find({ guildId }).sort({ lastAttemptAt: -1 }).limit(limit).lean();
    return documents.flatMap(document => decodeAdAttempt(document) ?? []);
  }

  async function recordAttempt(
    guildId: string,
    userId: string,
    channelId: string | null,
    summary: string,
    now = dateNow(),
    deleted = true
  ): Promise<StrikeOutcome> {
    const deletedIncrement = deleted ? 1 : 0;
    const id = `${guildId}:${userId}`;
    await attempts.updateOne(
      { _id: id },
      {
        $setOnInsert: {
          _id: id, guildId, userId, strikes: 0, totalDeleted: 0, totalDetected: 0, totalWarns: 0,
          lastAttemptAt: null, lastChannelId: null, history: []
        }
      },
      { upsert: true }
    );

    const bumped = await attempts.updateOne(
      { _id: id, strikes: { $lt: AD_STRIKE_LIMIT - 1 } },
      {
        $inc: { strikes: 1, totalDeleted: deletedIncrement, totalDetected: 1 },
        $set: { lastAttemptAt: now, lastChannelId: channelId },
        $push: { history: { $each: [{ at: now, channelId, summary, warned: false, deleted }], $slice: -HISTORY_LIMIT } }
      }
    );
    if (updatedDocument(bumped)) {
      const stored = await readAttempts(guildId, userId);
      return strikeOutcome(stored?.strikes ?? 1);
    }

    await attempts.updateOne(
      { _id: id },
      {
        $inc: { totalDeleted: deletedIncrement, totalWarns: 1, totalDetected: 1 },
        $set: { strikes: 0, lastAttemptAt: now, lastChannelId: channelId },
        $push: { history: { $each: [{ at: now, channelId, summary, warned: true, deleted }], $slice: -HISTORY_LIMIT } }
      }
    );
    return strikeOutcome(AD_STRIKE_LIMIT);
  }

  async function markWarnFailed(guildId: string, userId: string, at: Date): Promise<boolean> {
    const result = await attempts.updateOne(
      { _id: `${guildId}:${userId}`, history: { $elemMatch: { at, warned: true } } },
      { $inc: { totalWarns: -1 }, $set: { "history.$.warned": false } }
    );
    return updatedDocument(result);
  }

  return {
    createRequest,
    readRequest,
    listRequests,
    resolveRequest,
    cancelRequest,
    consumeApproval,
    cancelActiveRequests,
    readAttempts,
    listAttempts,
    recordAttempt,
    markWarnFailed,
    expireStale
  };
}

export type AdProtectionRepository = ReturnType<typeof createAdProtectionRepository>;
