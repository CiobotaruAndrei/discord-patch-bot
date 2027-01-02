"use strict";

import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { idIfKnown, requiredId } from "../../shared/knownIds.js";
import { numberFrom } from "../../shared/plainValues.js";
import { recordsIn } from "../../shared/unknownValues.js";
import { MASS_MODERATION_WINDOW_MS, stillCounted } from "./massModerationTypes.js";
import { updatedDocument } from "../../shared/persistenceOutcome.js";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { MassModerationAction, MassModerationEvent, MassModerationWindow } from "./massModerationTypes.js";

export interface MassModerationModelLike {
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildMassModerationWindows", Filter>) => { lean: () => Promise<Record<string, unknown> | null> };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"guildMassModerationWindows", Filter>,
    update: CollectionUpdate<"guildMassModerationWindows", Update>,
    options?: Record<string, unknown>
  ) => Promise<WriteCounts | null | undefined>;
}

function asEvents(value: unknown): MassModerationEvent[] {
  return recordsIn(value)
    .flatMap(entry => {
      const auditId = idIfKnown(entry.auditId);
      const targetId = idIfKnown(entry.targetId);
      return auditId && targetId ? [{ entry, auditId, targetId }] : [];
    })
    .map(({ entry, auditId, targetId }) => ({
      auditId,
      targetId,
      action: (entry.action === "ban" ? "ban" : "kick") as MassModerationAction,
      at: entry.at instanceof Date ? entry.at : new Date(numberFrom(entry.at))
    }))
    .filter(event => Number.isFinite(event.at.getTime()));
}

export function createMassModerationRepository(model: MassModerationModelLike) {
  function documentId(guildId: string, actorId: string): string {
    return `${guildId}:${actorId}`;
  }

  async function read(guildId: string, actorId: string): Promise<MassModerationWindow | null> {
    const document = await model.findOne({ _id: documentId(guildId, actorId) }).lean();
    if (!document) return null;
    return {
      _id: requiredId(document._id, "massModeration._id"),
      guildId,
      actorId,
      events: asEvents(document.events),
      sanctionedAt: document.sanctionedAt instanceof Date ? document.sanctionedAt : null
    };
  }

  async function record(
    guildId: string,
    actorId: string,
    event: { auditId: string; targetId: string; action: MassModerationAction },
    now: Date
  ): Promise<MassModerationWindow> {
    const existing = await read(guildId, actorId);
    const previous = stillCounted(existing?.events ?? [], now);
    const alreadySeen = event.auditId.length > 0 && previous.some(entry => entry.auditId === event.auditId);
    const events = alreadySeen ? previous : [...previous, { ...event, at: now }];
    const sanctionedAt = existing?.sanctionedAt && existing.sanctionedAt.getTime() > now.getTime() - MASS_MODERATION_WINDOW_MS
      ? existing.sanctionedAt
      : null;

    await model.updateOne(
      { _id: documentId(guildId, actorId) },
      { $set: { guildId, actorId, events, sanctionedAt, updatedAt: now } },
      { upsert: true }
    );

    return { _id: documentId(guildId, actorId), guildId, actorId, events, sanctionedAt };
  }

  async function claimSanction(guildId: string, actorId: string, now: Date): Promise<boolean> {
    const cutoff = new Date(now.getTime() - MASS_MODERATION_WINDOW_MS);
    const result = await model.updateOne(
      { _id: documentId(guildId, actorId), $or: [{ sanctionedAt: null }, { sanctionedAt: { $lte: cutoff } }] },
      { $set: { sanctionedAt: now } }
    );
    return updatedDocument(result);
  }

  async function clear(guildId: string, actorId: string): Promise<void> {
    await model.updateOne(
      { _id: documentId(guildId, actorId) },
      { $set: { events: [], sanctionedAt: null } }
    );
  }

  return { record, claimSanction, clear };
}
