"use strict";

import type { GuildCountModel } from "../guild-config/guildDocumentWrites.js";
import type { DrainOutboxResult } from "../notification-delivery/outboxTypes.js";
import type { OutboxDiscordClient } from "../notification-delivery/outboundChannel.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { DeadLetterModelLike } from "../dead-letters/deadLetterRepository.js";
import type { OutboxRuntimeDeps } from "./notificationOutbox.js";

import {
  createOutboundChannelResolver,
  isPermanentDiscordError
} from "../notification-delivery/outboundChannel.js";
import { createOutboxRuntime, applyDedupeMarker, messageHasDedupeMarker, outboxDedupeMarker } from "./notificationOutbox.js";
import { createOutboxDelivery } from "./outboxDelivery.js";
import { buildDeadLetterEntry, deadLetterTitleFromPayload } from "../dead-letters/deadLetter.js";
import { recordDeadLetters } from "../dead-letters/deadLetterRepository.js";
import { createDefaultDiscordSendLimiter } from "./discordRateLimiter.js";
import type { NotificationKind } from "../../shared/notificationKinds.js";
import { notificationKindOr, subscriptionFilterFor } from "../../shared/notificationKinds.js";

const OUTBOX_MAX_ATTEMPTS = 5;
const OUTBOX_BACKOFF_MS = 60_000;

interface OutboxJobShape { _id?: unknown; guildId: string; channelId: string; kind: NotificationKind; payload: unknown; attempts?: number; deliveries?: number; dedupeKey?: string; manual?: boolean; }

export function outboxSubscriptionFilter(job: OutboxJobShape) {
  return subscriptionFilterFor({
    kind: notificationKindOr(job.kind),
    guildId: job.guildId,
    channelId: job.channelId,
    manual: job.manual
  });
}

export function createIsStillSubscribed(GuildModel: GuildCountModel) {
  return (job: OutboxJobShape): Promise<boolean> => GuildModel.countDocuments(outboxSubscriptionFilter(job)).then(count => count > 0);
}

export interface OutboxServicesDeps {
  env: RuntimeEnv;
  GuildModel: GuildCountModel;
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "insertMany" | "find" | "deleteMany">;
  NotificationOutboxModel: OutboxRuntimeDeps["NotificationOutboxModel"];
  NotificationOutboxSentModel: OutboxRuntimeDeps["NotificationOutboxSentModel"];
  logger: LoggerFunction;
  withMongoRetry: OutboxRuntimeDeps["withMongoRetry"];
  canSendEmbeds(channel: unknown, botId: string): boolean;
}

export function createOutboxServices(deps: OutboxServicesDeps) {
  const {
    NOTIFICATION_OUTBOX_ENABLED: outboxEnabled,
    NOTIFICATION_OUTBOX_DRAIN_LIMIT: OUTBOX_DRAIN_LIMIT,
    NOTIFICATION_OUTBOX_CHANNEL_CONCURRENCY: OUTBOX_CHANNEL_CONCURRENCY,
    NOTIFICATION_OUTBOX_MAX_AGE_MS: OUTBOX_MAX_AGE_MS,
    NOTIFICATION_OUTBOX_RECOVERY_VERIFY: OUTBOX_RECOVERY_VERIFY,
    NOTIFICATION_OUTBOX_RECOVERY_STRICT: OUTBOX_RECOVERY_STRICT,
    NOTIFICATION_OUTBOX_RECOVERY_HISTORY_LIMIT: OUTBOX_RECOVERY_HISTORY_LIMIT
  } = deps.env;
  const {
    GuildModel, GuildDeadLetterModel, logger, canSendEmbeds, withMongoRetry,
    NotificationOutboxModel, NotificationOutboxSentModel
  } = deps;

  const outbox = createOutboxRuntime({ NotificationOutboxModel, NotificationOutboxSentModel, withMongoRetry, logger });
  const enqueueOutbox = outboxEnabled ? outbox.enqueueOutbox : undefined;

  const sendLimiter = createDefaultDiscordSendLimiter(deps.env);
  const resolveOutboundChannel = createOutboundChannelResolver({ logger, canSendEmbeds, acquireSendSlot: () => sendLimiter.acquire(), enqueueOutbox });

  const outboxDelivery = createOutboxDelivery({
    canSendEmbeds,
    isPermanentDiscordError,
    acquireSendSlot: () => sendLimiter.acquire(),
    applyDedupeMarker, messageHasDedupeMarker, outboxDedupeMarker,
    recoveryVerify: OUTBOX_RECOVERY_VERIFY,
    recoveryStrict: OUTBOX_RECOVERY_STRICT,
    historyLimit: OUTBOX_RECOVERY_HISTORY_LIMIT
  });

  async function recordOutboxDeadLetter(job: OutboxJobShape, reason: string): Promise<void> {
    await recordDeadLetters(GuildDeadLetterModel, job.guildId, [buildDeadLetterEntry({
      kind: job.kind, itemId: String(job._id ?? ""), title: deadLetterTitleFromPayload(job.payload), channelId: job.channelId, dedupeKey: job.dedupeKey, reason, attempts: (job.attempts || 0) + 1
    })]).catch((err: unknown) => {
      logger("WARN", "OUTBOX", `Nu am putut scrie intrarea de audit dead-letter pentru guild ${job.guildId}`, err);
      throw err;
    });
  }

  async function drainOutbox(client: OutboxDiscordClient, shouldAbort?: () => boolean): Promise<DrainOutboxResult> {
    return outbox.drainOutbox({
      deliver: (job: OutboxJobShape) => outboxDelivery.deliver(client, job),
      isStillSubscribed: createIsStillSubscribed(GuildModel),
      recordDeadLetter: recordOutboxDeadLetter,
      maxAttempts: OUTBOX_MAX_ATTEMPTS,
      backoffMs: OUTBOX_BACKOFF_MS,
      limit: OUTBOX_DRAIN_LIMIT,
      channelConcurrency: OUTBOX_CHANNEL_CONCURRENCY,
      maxAgeMs: OUTBOX_MAX_AGE_MS,
      shouldAbort
    });
  }

  return { enqueueOutbox, resolveOutboundChannel, drainOutbox };
}

type OutboxServices = ReturnType<typeof createOutboxServices>;
export type OutboundChannelResolver = OutboxServices["resolveOutboundChannel"];
