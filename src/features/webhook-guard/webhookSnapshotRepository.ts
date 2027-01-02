"use strict";

import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { idIfKnown, requiredId } from "../../shared/knownIds.js";
import { recordsIn } from "../../shared/unknownValues.js";
import { updatedDocument } from "../../shared/persistenceOutcome.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { WebhookSnapshotEntry, WebhookSnapshotRecord } from "./webhookGuardTypes.js";

export interface WebhookSnapshotModelLike {
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildWebhookSnapshots", Filter>) => { lean: () => Promise<Record<string, unknown> | null> };
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildWebhookSnapshots", Filter>) => { lean: () => Promise<ReadonlyArray<Record<string, unknown>>> };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"guildWebhookSnapshots", Filter>,
    update: CollectionUpdate<"guildWebhookSnapshots", Update>,
    options?: Record<string, unknown>
  ) => Promise<WriteCounts | null | undefined>;
  deleteMany: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildWebhookSnapshots", Filter>) => Promise<{ deletedCount?: number } | null | undefined>;
}

function asEntries(value: unknown): WebhookSnapshotEntry[] {
  return recordsIn(value)
    .flatMap(entry => {
      const webhookId = idIfKnown(entry.webhookId);
      const channelId = idIfKnown(entry.channelId);
      return webhookId && channelId ? [{ entry, webhookId, channelId }] : [];
    })
    .map(({ entry, webhookId, channelId }) => ({
      webhookId,
      channelId,
      name: typeof entry.name === "string" ? entry.name : "",
      avatar: typeof entry.avatar === "string" ? entry.avatar : null,
      creatorId: typeof entry.creatorId === "string" ? entry.creatorId : null
    }));
}

export function createWebhookSnapshotRepository(model: WebhookSnapshotModelLike) {
  function documentId(guildId: string, channelId: string): string {
    return `${guildId}:${channelId}`;
  }

  async function read(guildId: string, channelId: string): Promise<WebhookSnapshotRecord | null> {
    const document = await model.findOne({ _id: documentId(guildId, channelId) }).lean();
    return document ? recordFrom(document, guildId, channelId) : null;
  }

  async function list(guildId: string): Promise<WebhookSnapshotRecord[]> {
    return (await model.find({ guildId }).lean()).map(document => recordFrom(document, guildId, requiredId(document.channelId, "webhookSnapshot.channelId")));
  }

  function recordFrom(document: Record<string, unknown>, guildId: string, channelId: string): WebhookSnapshotRecord {
    return {
      _id: requiredId(document._id, "webhookSnapshot._id"),
      guildId,
      channelId,
      entries: asEntries(document.entries),
      capturedAt: document.capturedAt instanceof Date ? document.capturedAt : new Date(0),
      ownerInterventionAt: document.ownerInterventionAt instanceof Date ? document.ownerInterventionAt : null
    };
  }

  async function write(
    guildId: string,
    channelId: string,
    entries: readonly WebhookSnapshotEntry[],
    capturedAt: Date,
    stillUnresolved = false
  ): Promise<void> {
    await model.updateOne(
      { _id: documentId(guildId, channelId) },
      {
        $set: { guildId, channelId, entries: [...entries], capturedAt },
        ...(stillUnresolved ? {} : { $unset: { ownerInterventionAt: "" } })
      },
      { upsert: true }
    );
  }

  async function markOwnerIntervention(guildId: string, channelId: string, at: Date): Promise<boolean> {
    const result = await model.updateOne(
      { _id: documentId(guildId, channelId), ownerInterventionAt: null },
      { $set: { ownerInterventionAt: at } }
    );
    return updatedDocument(result);
  }

  async function removeOtherChannels(guildId: string, keptChannelIds: readonly string[]): Promise<void> {
    await model.deleteMany({ guildId, channelId: { $nin: [...keptChannelIds] } });
  }

  return { read, list, write, removeOtherChannels, markOwnerIntervention };
}
