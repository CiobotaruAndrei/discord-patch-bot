"use strict";

import { storedField } from "../../shared/storedField.js";
import type { CollectionDocument, CollectionFilter, CollectionProjection, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import { isDuplicateKeyError } from "../../shared/errors.js";
import { dateNow } from "../../shared/clock.js";
import { decodeRaidIncident } from "./raidIncidentDecoder.js";
import { createdDocument, updatedDocument } from "../../shared/persistenceOutcome.js";
import { canAdvance, newIncidentId } from "./antiRaidIncidentTypes.js";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type {
  LockedChannel,
  LockedChannelAccess,
  RaidIncidentRecord,
  RaidParticipant,
  RaidStage,
  SanctionStep
} from "./antiRaidIncidentTypes.js";

const PARTICIPANT_LIMIT = 500;

export interface RaidIncidentModelLike {
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildRaidIncidents", Filter>, projection?: CollectionProjection<"guildRaidIncidents">) => {
    sort: (spec: CollectionSort<"guildRaidIncidents">) => { lean: () => Promise<Record<string, unknown> | null> };
    lean: () => Promise<Record<string, unknown> | null>;
  };
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildRaidIncidents", Filter>, projection?: CollectionProjection<"guildRaidIncidents">) => {
    sort: (spec: CollectionSort<"guildRaidIncidents">) => { limit: (count: number) => { lean: () => Promise<Array<Record<string, unknown>>> } };
  };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"guildRaidIncidents", Filter>,
    update: CollectionUpdate<"guildRaidIncidents", Update>,
    options?: Record<string, unknown>
  ) => Promise<WriteCounts | null | undefined>;
}

interface OpenIncidentInput {
  guildId: string;
  triggerReason: string;
  manual?: boolean;
  dryRun?: boolean;
  stage?: RaidStage;
}

export interface ExpiredMute {
  incidentId: string;
  guildId: string;
  userId: string;
}

function unlessAlreadyOpen(error: unknown): null {
  if (isDuplicateKeyError(error)) return null;
  throw error;
}

export function createRaidIncidentRepository(model: RaidIncidentModelLike) {
  async function active(guildId: string): Promise<RaidIncidentRecord | null> {
    return decodeRaidIncident(await model.findOne({ guildId, stage: { $ne: "resolved" } }).sort({ startedAt: -1 }).lean());
  }

  async function resolveDryRuns(guildId: string, now = dateNow()): Promise<string[]> {
    const documents = await model
      .find({ guildId, dryRun: true, stage: { $ne: "resolved" } })
      .sort({ startedAt: 1 })
      .limit(50)
      .lean();
    const closed: string[] = [];
    for (const document of documents) {
      const record = decodeRaidIncident(document);
      if (!record) continue;
      const done = await model.updateOne(
        { _id: record._id, stage: { $ne: "resolved" } },
        { $set: { stage: "resolved", resolvedAt: now, lastActivityAt: now }, $unset: { activeKey: "" } }
      );
      if (updatedDocument(done)) closed.push(record._id);
    }
    return closed;
  }

  async function read(incidentId: string): Promise<RaidIncidentRecord | null> {
    return decodeRaidIncident(await model.findOne({ _id: incidentId }).lean());
  }

  async function latest(guildId: string): Promise<RaidIncidentRecord | null> {
    return decodeRaidIncident(await model.findOne({ guildId }).sort({ startedAt: -1 }).lean());
  }

  async function activeGuildIds(limit = 200): Promise<string[]> {
    const documents = await model.find({ stage: { $ne: "resolved" } }).sort({ startedAt: 1 }).limit(limit).lean();
    const guildIds = new Set<string>();
    for (const document of documents) {
      const guildId = document.guildId;
      if (typeof guildId === "string" && guildId) guildIds.add(guildId);
    }
    return [...guildIds];
  }

  async function history(guildId: string, limit = 20): Promise<RaidIncidentRecord[]> {
    const documents = await model.find({ guildId }).sort({ startedAt: -1 }).limit(limit).lean();
    return documents.flatMap(document => decodeRaidIncident(document) ?? []);
  }

  async function open(input: OpenIncidentInput, now = dateNow(), random?: () => number): Promise<RaidIncidentRecord | null> {
    const record: RaidIncidentRecord = {
      _id: newIncidentId(now.getTime(), random),
      activeKey: input.guildId,
      guildId: input.guildId,
      stage: input.stage ?? "suspected",
      startedAt: now,
      confirmedAt: input.stage && input.stage !== "suspected" ? now : null,
      resolvedAt: null,
      lastActivityAt: now,
      triggerReason: input.triggerReason,
      manual: input.manual === true,
      dryRun: input.dryRun === true,
      participants: [],
      lockedChannels: [],
      pendingActions: [],
      errors: [],
      raidWebhookIds: [],
      openChannelIds: [],
      temporaryMutes: [],
      closeRequested: false,
      restoreProgress: 0
    };
    const result = await model.updateOne({ _id: record._id }, { $setOnInsert: record }, { upsert: true })
      .catch(unlessAlreadyOpen);
    return createdDocument(result) ? record : null;
  }

  async function advance(incidentId: string, from: RaidStage, to: RaidStage, now = dateNow()): Promise<boolean> {
    if (!canAdvance(from, to)) return false;
    const set: CollectionDocument<"guildRaidIncidents"> = { stage: to, lastActivityAt: now };
    if (to === "confirmed") set.confirmedAt = now;
    if (to === "resolved") set.resolvedAt = now;
    return updatedDocument(await model.updateOne(
      { _id: incidentId, stage: from },
      { $set: set, $unset: to === "resolved" ? { activeKey: "" } : {} }
    ));
  }

  async function reopenContainment(incidentId: string, from: "cleanup" | "recovery", now = dateNow()): Promise<boolean> {
    return updatedDocument(await model.updateOne(
      { _id: incidentId, stage: from, closeRequested: { $ne: true } },
      { $set: { stage: "containment", lastActivityAt: now } }
    ));
  }

  async function touch(incidentId: string, now = dateNow()): Promise<boolean> {
    return updatedDocument(await model.updateOne({ _id: incidentId }, { $set: { lastActivityAt: now } }));
  }

  async function addParticipant(
    incidentId: string,
    userId: string,
    bot: boolean,
    now = dateNow()
  ): Promise<boolean> {
    const participant: RaidParticipant = {
      userId,
      bot,
      confirmedAt: now,
      state: "pending",
      appliedSteps: [],
      failedSteps: [],
      lastError: null
    };
    const result = await model.updateOne(
      { _id: incidentId, "participants.userId": { $ne: userId }, ...storedField(`participants.${PARTICIPANT_LIMIT - 1}`, { $exists: false }) },
      { $push: { participants: participant }, $set: { lastActivityAt: now } }
    );
    return updatedDocument(result);
  }

  async function removeParticipant(incidentId: string, userId: string, now = dateNow()): Promise<boolean> {
    const result = await model.updateOne(
      { _id: incidentId },
      { $pull: { participants: { userId } }, $set: { lastActivityAt: now } }
    );
    return updatedDocument(result);
  }

  async function recordSanction(
    incidentId: string,
    userId: string,
    step: SanctionStep,
    succeeded: boolean,
    error: string | null,
    now = dateNow()
  ): Promise<boolean> {
    const listField = succeeded ? "appliedSteps" : "failedSteps";
    const result = await model.updateOne(
      { _id: incidentId, participants: { $elemMatch: { userId, [listField]: { $ne: step } } } },
      {
        $push: storedField(`participants.$.${listField}`, step),
        $set: { lastActivityAt: now, "participants.$.lastError": error, ...(succeeded ? { "participants.$.state": "stopped" } : {}) }
      }
    );
    return updatedDocument(result);
  }

  async function rememberTemporaryMute(incidentId: string, userId: string, expiresAt: Date): Promise<boolean> {
    return updatedDocument(await model.updateOne(
      { _id: incidentId, "temporaryMutes.userId": { $ne: userId } },
      { $push: { temporaryMutes: { userId, expiresAt } } }
    ));
  }

  async function expiredMutes(now: Date, limit = 200): Promise<ExpiredMute[]> {
    const documents = await model
      .find({ "temporaryMutes.expiresAt": { $lte: now } })
      .sort({ startedAt: 1 })
      .limit(limit)
      .lean();
    return documents.flatMap(document => {
      const incident = decodeRaidIncident(document);
      if (!incident) return [];
      return (incident.temporaryMutes ?? [])
        .filter(entry => entry.expiresAt.getTime() <= now.getTime())
        .map(entry => ({ incidentId: incident._id, guildId: incident.guildId, userId: entry.userId }));
    });
  }

  async function hasUnexpiredMute(guildId: string, userId: string, now: Date): Promise<boolean> {
    return await model.findOne(
      { guildId, temporaryMutes: { $elemMatch: { userId, expiresAt: { $gt: now } } } },
      { _id: 1 }
    ).lean() !== null;
  }

  async function forgetTemporaryMute(incidentId: string, userId: string): Promise<boolean> {
    return updatedDocument(await model.updateOne({ _id: incidentId }, { $pull: { temporaryMutes: { userId } } }));
  }

  async function postponeTemporaryMute(incidentId: string, userId: string, expiresAt: Date): Promise<boolean> {
    return updatedDocument(await model.updateOne(
      { _id: incidentId, temporaryMutes: { $elemMatch: { userId } } },
      { $set: { "temporaryMutes.$.expiresAt": expiresAt } }
    ));
  }

  async function stopByOwner(incidentId: string, from: RaidStage, now = dateNow()): Promise<boolean> {
    if (!canAdvance(from, "recovery")) return false;
    return updatedDocument(await model.updateOne(
      { _id: incidentId, stage: from },
      { $set: { stage: "recovery", lastActivityAt: now, sanctionsStoppedAt: now } }
    ));
  }

  async function requestClose(incidentId: string): Promise<boolean> {
    return updatedDocument(await model.updateOne({ _id: incidentId, stage: "recovery" }, { $set: { closeRequested: true } }));
  }

  async function markParticipantFailed(incidentId: string, userId: string, error: string, now = dateNow()): Promise<boolean> {
    const result = await model.updateOne(
      { _id: incidentId, participants: { $elemMatch: { userId } } },
      { $set: { "participants.$.state": "failed", "participants.$.lastError": error, lastActivityAt: now } }
    );
    return updatedDocument(result);
  }

  async function lockChannel(
    incidentId: string,
    channelId: string,
    previousSendMessages: boolean | null,
    now = dateNow(),
    previousAccess: LockedChannelAccess | null = null
  ): Promise<boolean> {
    const relocked = await model.updateOne(
      { _id: incidentId, lockedChannels: { $elemMatch: { channelId, restoredAt: { $ne: null } } } },
      {
        $set: {
          "lockedChannels.$.restoredAt": null,
          "lockedChannels.$.previousSendMessages": previousSendMessages,
          "lockedChannels.$.previousAccess": previousAccess,
          "lockedChannels.$.lockedAt": now,
          lastActivityAt: now
        }
      }
    );
    if (updatedDocument(relocked)) return true;
    const locked: LockedChannel = { channelId, previousSendMessages, previousAccess, lockedAt: now, restoredAt: null };
    const result = await model.updateOne(
      { _id: incidentId, "lockedChannels.channelId": { $ne: channelId } },
      { $push: { lockedChannels: locked }, $set: { lastActivityAt: now } }
    );
    return updatedDocument(result);
  }

  async function markChannelRestored(incidentId: string, channelId: string, now = dateNow()): Promise<boolean> {
    const result = await model.updateOne(
      { _id: incidentId, lockedChannels: { $elemMatch: { channelId, restoredAt: null } } },
      { $set: { "lockedChannels.$.restoredAt": now } }
    );
    return updatedDocument(result);
  }

  async function recordRaidWebhook(incidentId: string, webhookId: string): Promise<boolean> {
    return updatedDocument(await model.updateOne(
      { _id: incidentId, raidWebhookIds: { $ne: webhookId } },
      { $push: { raidWebhookIds: webhookId } }
    ));
  }

  async function recordOpenChannel(incidentId: string, channelId: string): Promise<boolean> {
    return updatedDocument(await model.updateOne(
      { _id: incidentId, openChannelIds: { $ne: channelId } },
      { $push: { openChannelIds: channelId } }
    ));
  }

  async function recordRaidResource(incidentId: string, surface: "channel" | "role", resourceId: string): Promise<boolean> {
    const field = surface === "role" ? "raidCreatedRoleIds" : "raidCreatedChannelIds";
    return updatedDocument(await model.updateOne(
      { _id: incidentId, ...storedField(field, { $ne: resourceId }) },
      { $push: storedField(field, resourceId) }
    ));
  }

  async function recordError(incidentId: string, message: string, now = dateNow()): Promise<boolean> {
    const result = await model.updateOne(
      { _id: incidentId },
      { $push: { errors: { $each: [message], $slice: -50 } }, $set: { lastActivityAt: now } }
    );
    return updatedDocument(result);
  }

  async function setPendingActions(incidentId: string, actions: readonly string[]): Promise<boolean> {
    return updatedDocument(await model.updateOne({ _id: incidentId }, { $set: { pendingActions: [...actions] } }));
  }

  async function setRestoreProgress(incidentId: string, progress: number): Promise<boolean> {
    const clamped = Math.min(100, Math.max(0, Math.round(progress)));
    return updatedDocument(await model.updateOne({ _id: incidentId }, { $set: { restoreProgress: clamped } }));
  }

  return {
    active,
    resolveDryRuns,
    activeGuildIds,
    read,
    latest,
    history,
    open,
    advance,
    reopenContainment,
    touch,
    addParticipant,
    removeParticipant,
    recordSanction,
    rememberTemporaryMute,
    expiredMutes,
    hasUnexpiredMute,
    forgetTemporaryMute,
    postponeTemporaryMute,
    stopByOwner,
    requestClose,
    markParticipantFailed,
    lockChannel,
    markChannelRestored,
    recordError,
    recordRaidWebhook,
    recordOpenChannel,
    recordRaidResource,
    setPendingActions,
    setRestoreProgress
  };
}

export type RaidIncidentRepository = ReturnType<typeof createRaidIncidentRepository>;
