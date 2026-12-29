"use strict";

import { createdDocument, updatedDocument } from "../../shared/persistenceOutcome.js";
import { decodeRaidSnapshot, decodeRecoveryOperations, decodeRemaps } from "./raidSnapshotDecoder.js";
import { baselineId } from "./raidBaselineSnapshot.js";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { RaidSnapshot, RecoveryOperation, RecoveryStatus } from "./raidSnapshotTypes.js";
import type { BaselineRecord } from "./raidBaselineSnapshot.js";
import type { ResourceRemap } from "./raidSnapshotTypes.js";

export interface RaidSnapshotModelLike {
  findOne(filter: Record<string, unknown>): { lean(): Promise<Record<string, unknown> | null> };
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: Record<string, unknown>
  ): Promise<WriteCounts | null | undefined>;
}

export interface RaidSnapshotRecord {
  _id: string;
  incidentId: string;
  guildId: string;
  snapshot: RaidSnapshot;
  operations: RecoveryOperation[];
  remaps: ResourceRemap[];
}

export function createRaidSnapshotRepository(model: RaidSnapshotModelLike) {
  async function read(incidentId: string): Promise<RaidSnapshotRecord | null> {
    const document = await model.findOne({ _id: incidentId }).lean();
    if (!document) return null;
    return {
      _id: String(document._id),
      incidentId,
      guildId: String(document.guildId ?? ""),
      snapshot: decodeRaidSnapshot(document.snapshot, new Date(0)),
      operations: decodeRecoveryOperations(document.operations),
      remaps: decodeRemaps(document.remaps)
    };
  }

  async function capture(incidentId: string, guildId: string, snapshot: RaidSnapshot): Promise<boolean> {
    const result = await model.updateOne(
      { _id: incidentId },
      { $setOnInsert: { _id: incidentId, guildId, snapshot, operations: [], capturedAt: snapshot.capturedAt } },
      { upsert: true }
    );
    return createdDocument(result);
  }

  async function savePlan(incidentId: string, operations: readonly RecoveryOperation[]): Promise<boolean> {
    const result = await model.updateOne({ _id: incidentId }, { $set: { operations: [...operations] } });
    return updatedDocument(result);
  }

  async function markOperation(
    incidentId: string,
    kind: RecoveryOperation["kind"],
    resourceId: string,
    status: RecoveryStatus,
    detail: string | null
  ): Promise<boolean> {
    const record = await read(incidentId);
    if (!record) return false;
    const operations = record.operations.map(operation =>
      operation.kind === kind && operation.resourceId === resourceId
        ? { ...operation, status, detail, attempts: operation.attempts + 1 }
        : operation
    );
    return savePlan(incidentId, operations);
  }

  async function markStarted(incidentId: string, kind: RecoveryOperation["kind"], resourceId: string, startedAt: Date): Promise<boolean> {
    const record = await read(incidentId);
    if (!record) return false;
    return savePlan(incidentId, record.operations.map(operation =>
      operation.kind === kind && operation.resourceId === resourceId ? { ...operation, startedAt } : operation));
  }

  async function readBaseline(guildId: string): Promise<BaselineRecord | null> {
    const document = await model.findOne({ _id: baselineId(guildId) }).lean();
    if (!document) return null;
    return {
      guildId,
      snapshot: decodeRaidSnapshot(document.snapshot, new Date(0)),
      frozenAt: document.frozenAt instanceof Date ? document.frozenAt : null,
      remaps: decodeRemaps(document.remaps)
    };
  }

  async function writeBaseline(guildId: string, snapshot: RaidSnapshot): Promise<boolean> {
    const result = await model.updateOne(
      { _id: baselineId(guildId), frozenAt: null },
      { $set: { guildId, snapshot, capturedAt: snapshot.capturedAt, frozenAt: null, remaps: [] } },
      { upsert: true }
    );
    return createdDocument(result) || updatedDocument(result);
  }

  async function freezeBaseline(guildId: string, at: Date): Promise<boolean> {
    const result = await model.updateOne(
      { _id: baselineId(guildId), frozenAt: null },
      { $set: { frozenAt: at } }
    );
    return updatedDocument(result);
  }

  async function thawBaseline(guildId: string, frozenBefore?: Date): Promise<boolean> {
    const result = await model.updateOne(
      { _id: baselineId(guildId), ...(frozenBefore ? { frozenAt: { $lt: frozenBefore } } : {}) },
      { $set: { frozenAt: null } }
    );
    return updatedDocument(result);
  }

  async function appendOperation(incidentId: string, entry: RecoveryOperation): Promise<boolean> {
    const result = await model.updateOne(
      { _id: incidentId, operations: { $not: { $elemMatch: { kind: entry.kind, resourceId: entry.resourceId } } } },
      { $push: { operations: entry } }
    );
    if (updatedDocument(result)) return true;

    const stored = await read(incidentId).catch(() => null);
    return stored?.operations.some(operation =>
      operation.kind === entry.kind && operation.resourceId === entry.resourceId) === true;
  }

  async function rememberRemap(incidentId: string, remap: ResourceRemap): Promise<boolean> {
    const result = await model.updateOne(
      { _id: incidentId },
      { $push: { remaps: remap } }
    );
    return updatedDocument(result);
  }

  return {
    read, capture, savePlan, markStarted, markOperation, appendOperation, rememberRemap,
    readBaseline, writeBaseline, freezeBaseline, thawBaseline
  };
}
