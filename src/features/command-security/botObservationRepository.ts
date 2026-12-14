"use strict";

import type { ModerationGuildModel } from "../moderation/moderationRepository.js";
import { dateOrNull, isRecord, listOf, memberOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import { matchedDocument, updatedDocument } from "../../shared/persistenceOutcome.js";

export interface BotObservationEvent {
  key: string;
  kind: string;
  at: Date;
  confirmed: boolean;
}

const APPROVALS = ["owner", "one-time", "unapproved-removal-failed"] as const;
const RISKS = ["normal", "suspicious", "dangerous"] as const;

export interface BotObservationRecord {
  botId: string;
  requesterId: string;
  approval: typeof APPROVALS[number];
  initialRisk: typeof RISKS[number];
  joinedAt: Date;
  observeUntil: Date;
  lastActivityAt: Date;
  eventKeys: string[];
  recentEvents: BotObservationEvent[];
  lastBurstAlertAt: Date | null;
}

export type BotObservationModelLike = ModerationGuildModel;

export interface StartBotObservationInput {
  botId: string;
  requesterId: string;
  approval: BotObservationRecord["approval"];
  initialRisk: BotObservationRecord["initialRisk"];
  joinedAt: Date;
}

export interface RecordedObservationEvent {
  observed: boolean;
  duplicate: boolean;
  recentCount: number;
  burstStarted: boolean;
}

const OBSERVATION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const BURST_WINDOW_MS = 60_000;
const BURST_THRESHOLD = 5;
const MAX_EVENTS = 64;

async function resolveDocument(value: ReturnType<ModerationGuildModel["findOne"]>): Promise<unknown> {
  return "lean" in value ? value.lean() : value;
}

function isDuplicateKey(error: unknown): boolean {
  return error instanceof Object && Reflect.get(error, "code") === 11000;
}

export async function startBotObservation(
  model: BotObservationModelLike,
  guildId: string,
  input: StartBotObservationInput
): Promise<void> {
  const observeUntil = new Date(input.joinedAt.getTime() + OBSERVATION_WINDOW_MS);
  const reset = {
    requesterId: input.requesterId,
    approval: input.approval,
    initialRisk: input.initialRisk,
    joinedAt: input.joinedAt,
    observeUntil,
    lastActivityAt: input.joinedAt,
    eventKeys: [],
    recentEvents: [],
    lastBurstAlertAt: null
  };
  const existing = await model.updateOne(
    { _id: guildId, "botObservations.botId": input.botId },
    { $set: Object.fromEntries(Object.entries(reset).map(([key, value]) => [`botObservations.$[entry].${key}`, value])) },
    { arrayFilters: [{ "entry.botId": input.botId }] }
  );
  if (matchedDocument(existing)) return;
  await model.updateOne(
    { _id: guildId, botObservations: { $not: { $elemMatch: { botId: input.botId } } } },
    { $push: { botObservations: { botId: input.botId, ...reset } } },
    { upsert: true }
  ).catch((error: unknown) => {
    if (!isDuplicateKey(error)) throw error;
  });
}

function observedEvents(value: unknown): BotObservationEvent[] {
  return recordsIn(value).flatMap(entry => {
    const at = dateOrNull(entry.at);
    return at ? [{ key: textOf(entry.key), kind: textOf(entry.kind), at, confirmed: entry.confirmed === true }] : [];
  });
}

function observedRecord(document: unknown, botId: string): BotObservationRecord | null {
  const record = recordsIn(isRecord(document) ? document.botObservations : null).find(entry => entry.botId === botId);
  const joinedAt = dateOrNull(record?.joinedAt);
  const observeUntil = dateOrNull(record?.observeUntil);
  if (!record || !joinedAt || !observeUntil) return null;
  return {
    botId,
    requesterId: textOf(record.requesterId),
    approval: memberOf(APPROVALS, record.approval) ?? "unapproved-removal-failed",
    initialRisk: memberOf(RISKS, record.initialRisk) ?? "suspicious",
    joinedAt,
    observeUntil,
    lastActivityAt: dateOrNull(record.lastActivityAt) ?? joinedAt,
    eventKeys: listOf(record.eventKeys).filter(key => typeof key === "string"),
    recentEvents: observedEvents(record.recentEvents),
    lastBurstAlertAt: dateOrNull(record.lastBurstAlertAt)
  };
}

export async function recordBotObservationEvent(
  model: BotObservationModelLike,
  guildId: string,
  botId: string,
  event: BotObservationEvent
): Promise<RecordedObservationEvent> {
  const inserted = await model.updateOne(
    {
      _id: guildId,
      botObservations: {
        $elemMatch: {
          botId,
          observeUntil: { $gt: event.at },
          eventKeys: { $ne: event.key }
        }
      }
    },
    {
      $set: { "botObservations.$[entry].lastActivityAt": event.at },
      $push: {
        "botObservations.$[entry].eventKeys": { $each: [event.key], $slice: -MAX_EVENTS },
        "botObservations.$[entry].recentEvents": { $each: [event], $slice: -MAX_EVENTS }
      }
    },
    { arrayFilters: [{ "entry.botId": botId, "entry.observeUntil": { $gt: event.at } }] }
  );
  const document = await resolveDocument(model.findOne({ _id: guildId, "botObservations.botId": botId }));
  const observation = observedRecord(document, botId);
  if (!observation || observation.observeUntil.getTime() <= event.at.getTime()) {
    return { observed: false, duplicate: false, recentCount: 0, burstStarted: false };
  }
  if (!updatedDocument(inserted)) {
    return { observed: true, duplicate: true, recentCount: 0, burstStarted: false };
  }
  const cutoff = event.at.getTime() - BURST_WINDOW_MS;
  const recentCount = observation.recentEvents.filter(item => item.at.getTime() >= cutoff).length;
  if (recentCount < BURST_THRESHOLD) {
    return { observed: true, duplicate: false, recentCount, burstStarted: false };
  }
  const claimed = await model.updateOne(
    {
      _id: guildId,
      botObservations: {
        $elemMatch: {
          botId,
          observeUntil: { $gt: event.at },
          $or: [{ lastBurstAlertAt: null }, { lastBurstAlertAt: { $lt: new Date(cutoff) } }]
        }
      }
    },
    { $set: { "botObservations.$[entry].lastBurstAlertAt": event.at } },
    { arrayFilters: [{ "entry.botId": botId }] }
  );
  return {
    observed: true,
    duplicate: false,
    recentCount,
    burstStarted: updatedDocument(claimed)
  };
}

export type ObservationAdminAlert = (kind: string, title: string, body: string, guildId?: string) => Promise<unknown>;

export async function observeConfirmedBotAction(
  model: BotObservationModelLike,
  adminAlert: ObservationAdminAlert,
  guildId: string,
  actorId: string,
  auditEntryId: string,
  kind: string,
  at: Date
): Promise<RecordedObservationEvent | null> {
  if (!guildId || !actorId || !auditEntryId) return null;
  const observation = await recordBotObservationEvent(model, guildId, actorId, {
    key: `audit:${auditEntryId}`,
    kind,
    at,
    confirmed: true
  });
  if (observation.burstStarted) {
    await adminAlert(
      "security:bot-observation-burst",
      "Rafala de activitate sensibila a unui bot monitorizat",
      `Bot ${actorId}; ${observation.recentCount} actiuni corelate precis prin Audit Log intr-un minut; verificare owner urgenta`,
      guildId
    );
  }
  return observation;
}

export default { startBotObservation, recordBotObservationEvent, observeConfirmedBotAction };
