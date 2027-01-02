"use strict";

import type { CollectionDocument, CollectionFilter, CollectionProjection, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import { isDeepStrictEqual } from "node:util";

import { dateNow } from "../../shared/clock.js";
import { decodeProtectedResource } from "./protectedResourceDecoder.js";
import { createdDocument, updatedDocument } from "../../shared/persistenceOutcome.js";

import type { RestoredTarget } from "./protectedResourcePrevention.js";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { ProtectedResourceRecord, ProtectedResourceType } from "./protectedResourceTypes.js";
import type { ProtectedResourceSnapshot } from "../resource-state/resourceState.js";

export const PROTECTED_RESOURCE_LIMIT = 100;

export interface ProtectedResourceModelLike {
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildProtectedResources", Filter>, projection?: CollectionProjection<"guildProtectedResources">) => {
    lean: () => Promise<Record<string, unknown> | null>;
  };
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildProtectedResources", Filter>, projection?: CollectionProjection<"guildProtectedResources">) => {
    sort: (spec: CollectionSort<"guildProtectedResources">) => { limit: (count: number) => { lean: () => Promise<Array<Record<string, unknown>>> } };
  };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"guildProtectedResources", Filter>,
    update: CollectionUpdate<"guildProtectedResources", Update>,
    options?: Record<string, unknown>
  ) => Promise<WriteCounts | null | undefined>;
  deleteOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildProtectedResources", Filter>) => Promise<{ deletedCount?: number } | null | undefined>;
}

interface AddProtectedResourceInput {
  guildId: string;
  resourceId: string;
  type: ProtectedResourceType;
  addedBy: string;
  snapshot: ProtectedResourceSnapshot;
  degraded: boolean;
  degradedReasons: readonly string[];
  preventionApplied: boolean;
  preventionTargets?: readonly RestoredTarget[];
}

export type AddProtectedResourceOutcome =
  | { kind: "added"; record: ProtectedResourceRecord }
  | { kind: "already-protected" }
  | { kind: "limit-reached"; limit: number };

function withReplacedReference(snapshot: ProtectedResourceSnapshot, previousId: string, nextId: string): ProtectedResourceSnapshot {
  return {
    ...snapshot,
    parentId: snapshot.parentId === previousId ? nextId : snapshot.parentId,
    overwrites: snapshot.overwrites
      .map(overwrite => overwrite.id === previousId ? { ...overwrite, id: nextId } : overwrite)
      .sort((left, right) => left.id.localeCompare(right.id))
  };
}

const REFERENCE_ATTEMPTS = 5;

export function createProtectedResourceRepository(model: ProtectedResourceModelLike) {
  function documentId(guildId: string, resourceId: string): string {
    return `${guildId}:${resourceId}`;
  }

  async function list(guildId: string, limit = PROTECTED_RESOURCE_LIMIT): Promise<ProtectedResourceRecord[]> {
    const documents = await model.find({ guildId }).sort({ addedAt: 1 }).limit(limit).lean();
    return documents
      .flatMap(document => decodeProtectedResource(document) ?? []);
  }

  async function read(guildId: string, resourceId: string): Promise<ProtectedResourceRecord | null> {
    return decodeProtectedResource(await model.findOne({ _id: documentId(guildId, resourceId) }).lean());
  }

  async function add(input: AddProtectedResourceInput, now = dateNow()): Promise<AddProtectedResourceOutcome> {
    const existing = await read(input.guildId, input.resourceId);
    if (existing) return { kind: "already-protected" };

    const current = await list(input.guildId, PROTECTED_RESOURCE_LIMIT);
    if (current.length >= PROTECTED_RESOURCE_LIMIT) return { kind: "limit-reached", limit: PROTECTED_RESOURCE_LIMIT };

    const record: ProtectedResourceRecord = {
      _id: documentId(input.guildId, input.resourceId),
      guildId: input.guildId,
      resourceId: input.resourceId,
      type: input.type,
      addedBy: input.addedBy,
      addedAt: now,
      snapshot: input.snapshot,
      snapshotAt: now,
      degraded: input.degraded,
      degradedReasons: [...input.degradedReasons],
      preventionApplied: input.preventionApplied,
      preventionTargets: [...(input.preventionTargets ?? [])],
      lastRestoredAt: null,
      recreatedFromId: null
    };
    const result = await model.updateOne({ _id: record._id }, { $setOnInsert: record }, { upsert: true });
    return createdDocument(result) ? { kind: "added", record } : { kind: "already-protected" };
  }

  async function markDeletedDuringRaid(guildId: string, resourceId: string, at: Date): Promise<boolean> {
    const result = await model.updateOne(
      { _id: documentId(guildId, resourceId) },
      { $set: { deletedDuringRaidAt: at } }
    );
    return updatedDocument(result);
  }

  async function markOwnerInterventionRequired(guildId: string, resourceId: string, at: Date): Promise<boolean> {
    const result = await model.updateOne(
      { _id: documentId(guildId, resourceId) },
      { $set: { ownerInterventionAt: at } }
    );
    return updatedDocument(result);
  }

  async function clearOwnerIntervention(guildId: string, resourceId: string): Promise<boolean> {
    const result = await model.updateOne(
      { _id: documentId(guildId, resourceId) },
      { $set: { ownerInterventionAt: null } }
    );
    return updatedDocument(result);
  }

  async function remove(guildId: string, resourceId: string): Promise<boolean> {
    const result = await model.deleteOne({ _id: documentId(guildId, resourceId) });
    return (result?.deletedCount ?? 0) > 0;
  }

  async function refreshSnapshot(
    guildId: string,
    resourceId: string,
    snapshot: ProtectedResourceSnapshot,
    now = dateNow()
  ): Promise<boolean> {
    const result = await model.updateOne(
      { _id: documentId(guildId, resourceId) },
      { $set: { snapshot, snapshotAt: now } }
    );
    return updatedDocument(result);
  }

  async function changeSnapshot(
    guildId: string,
    resourceId: string,
    previous: ProtectedResourceSnapshot,
    next: ProtectedResourceSnapshot,
    now = dateNow()
  ): Promise<boolean> {
    const before = new Map<string, unknown>(Object.entries(previous));
    const changed = Object.entries(next).filter(([field, value]) => !isDeepStrictEqual(before.get(field), value));
    const result = await model.updateOne(
      { _id: documentId(guildId, resourceId) },
      { $set: { ...Object.fromEntries(changed.map(([field, value]) => [`snapshot.${field}`, value])), snapshotAt: now } }
    );
    return updatedDocument(result);
  }

  async function markReadiness(
    guildId: string,
    resourceId: string,
    degraded: boolean,
    reasons: readonly string[],
    preventionApplied: boolean,
    preventionTargets: readonly RestoredTarget[] = []
  ): Promise<boolean> {
    const result = await model.updateOne(
      { _id: documentId(guildId, resourceId) },
      { $set: { degraded, degradedReasons: [...reasons], preventionApplied, preventionTargets: [...preventionTargets] } }
    );
    return updatedDocument(result);
  }

  async function markRestored(
    guildId: string,
    resourceId: string,
    now = dateNow(),
    recreatedFromId: string | null = null
  ): Promise<boolean> {
    const set: CollectionDocument<"guildProtectedResources"> = { lastRestoredAt: now };
    if (recreatedFromId !== null) set.recreatedFromId = recreatedFromId;
    const result = await model.updateOne({ _id: documentId(guildId, resourceId) }, { $set: set });
    return updatedDocument(result);
  }

  async function rebind(
    guildId: string,
    previousResourceId: string,
    nextResourceId: string,
    now = dateNow()
  ): Promise<ProtectedResourceRecord | null> {
    const previous = await read(guildId, previousResourceId);
    if (!previous) return null;
    const record: ProtectedResourceRecord = {
      ...previous,
      _id: documentId(guildId, nextResourceId),
      resourceId: nextResourceId,
      lastRestoredAt: now,
      recreatedFromId: previousResourceId,
      deletedDuringRaidAt: null,
      ownerInterventionAt: null
    };
    await model.updateOne({ _id: record._id }, { $setOnInsert: record }, { upsert: true });
    await remove(guildId, previousResourceId);
    return record;
  }

  async function replaceReferences(guildId: string, previousId: string, nextId: string): Promise<number> {
    let replaced = 0;
    for (const listed of await list(guildId)) {
      if (await replaceIn(listed, previousId, nextId)) replaced += 1;
    }
    return replaced;
  }

  async function replaceIn(listed: ProtectedResourceRecord, previousId: string, nextId: string): Promise<boolean> {
    let record: ProtectedResourceRecord | null = listed;
    for (let attempt = 0; record && attempt < REFERENCE_ATTEMPTS; attempt += 1) {
      const targets = record.preventionTargets ?? [];
      const referenced = record.snapshot.parentId === previousId
        || record.snapshot.overwrites.some(overwrite => overwrite.id === previousId)
        || targets.some(target => target.id === previousId);
      if (!referenced) return false;
      const result = await model.updateOne(
        { _id: record._id, snapshotAt: record.snapshotAt },
        {
          $set: {
            snapshot: withReplacedReference(record.snapshot, previousId, nextId),
            preventionTargets: targets.map(target => target.id === previousId ? { ...target, id: nextId } : target)
          }
        }
      );
      if (updatedDocument(result)) return true;
      record = await read(record.guildId, record.resourceId);
    }
    if (record) throw new Error(`Referintele resursei protejate ${listed.resourceId} s-au schimbat prea des ca sa fie mutate.`);
    return false;
  }

  return {
    list,
    read,
    add,
    remove,
    refreshSnapshot,
    changeSnapshot,
    markReadiness,
    markRestored,
    rebind,
    replaceReferences,
    markDeletedDuringRaid,
    markOwnerInterventionRequired,
    clearOwnerIntervention
  };
}
