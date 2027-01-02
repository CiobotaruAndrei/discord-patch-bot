"use strict";

import { requiredId } from "../../shared/knownIds.js";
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
import { createOutboxDelivery, type PersonalAlertRecipient } from "./outboxDelivery.js";
import { buildDeadLetterEntry, deadLetterTitleFromPayload } from "../dead-letters/deadLetter.js";
import { recordDeadLetters } from "../dead-letters/deadLetterRepository.js";
import { createDefaultDiscordSendLimiter } from "./discordRateLimiter.js";
import type { OutboxKind } from "../notification-delivery/outboxTypes.js";
import { PERSONAL_ALERT_KIND, notificationKindOr, queuedMessageFilterFor } from "../../shared/notificationKinds.js";
import { describeValue } from "../../shared/plainValues.js";

const OUTBOX_MAX_ATTEMPTS = 5;
const OUTBOX_BACKOFF_MS = 60_000;

interface OutboxJobShape { _id?: unknown; guildId: string; channelId: string; kind: OutboxKind; payload: unknown; itemKey?: string | null; attempts?: number; deliveries?: number; dedupeKey?: string | null; manual?: boolean; }

export function outboxSubscriptionFilter(job: OutboxJobShape) {
  return queuedMessageFilterFor({
    kind: notificationKindOr(job.kind),
    guildId: job.guildId,
    channelId: job.channelId,
    manual: job.manual
  });
}

export function createIsStillSubscribed(GuildModel: GuildCountModel, personalAlerts: Pick<PersonalAlertRecipient, "isWaiting">) {
  return async (job: OutboxJobShape): Promise<boolean> => job.kind === PERSONAL_ALERT_KIND
    ? personalAlerts.isWaiting(job.channelId, requiredId(job.itemKey, "job.itemKey"))
    : GuildModel.countDocuments(outboxSubscriptionFilter(job)).then(count => count > 0);
}

export interface OutboxServicesDeps {
  env: RuntimeEnv;
  GuildModel: GuildCountModel;
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "insertMany" | "find" | "deleteMany">;
  NotificationOutboxModel: OutboxRuntimeDeps["NotificationOutboxModel"];
  NotificationOutboxSentModel: OutboxRuntimeDeps["NotificationOutboxSentModel"];
  logger: LoggerFunction;
  withMongoRetry: OutboxRuntimeDeps["withMongoRetry"];
  canSendEmbeds: (channel: unknown, botId: string) => boolean;
}

export function createOutboxServices(deps: OutboxServicesDeps, personalAlerts: PersonalAlertRecipient) {
  const {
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

  const { enqueueOutbox, queuedAnnouncements, drainOutbox: drain } = createOutboxRuntime({ NotificationOutboxModel, NotificationOutboxSentModel, withMongoRetry, logger });

  const sendLimiter = createDefaultDiscordSendLimiter(deps.env);
  const resolveOutboundChannel = createOutboundChannelResolver({ logger, canSendEmbeds, enqueueOutbox, queuedAnnouncements });

  const outboxDelivery = createOutboxDelivery({
    canSendEmbeds,
    isPermanentDiscordError,
    acquireSendSlot: () => sendLimiter.acquire(),
    applyDedupeMarker, messageHasDedupeMarker, outboxDedupeMarker,
    personalAlerts,
    recoveryVerify: OUTBOX_RECOVERY_VERIFY,
    recoveryStrict: OUTBOX_RECOVERY_STRICT,
    historyLimit: OUTBOX_RECOVERY_HISTORY_LIMIT
  });

  async function recordOutboxDeadLetter(job: OutboxJobShape, reason: string): Promise<void> {
    if (job.kind === PERSONAL_ALERT_KIND) {
      logger("WARN", "OUTBOX", `O alerta personala nu a putut fi livrata (${reason})`);
      return;
    }
    await recordDeadLetters(GuildDeadLetterModel, job.guildId, [buildDeadLetterEntry({
      kind: job.kind, itemId: describeValue(job._id), title: deadLetterTitleFromPayload(job.payload), channelId: job.channelId, dedupeKey: job.dedupeKey ?? undefined, reason, attempts: (job.attempts || 0) + 1
    })]).catch((err: unknown) => {
      logger("WARN", "OUTBOX", `Nu am putut scrie intrarea de audit dead-letter pentru guild ${job.guildId}`, err);
      throw err;
    });
  }

  async function drainOutbox(client: OutboxDiscordClient, shouldAbort?: () => boolean): Promise<DrainOutboxResult> {
    return drain({
      deliver: job => outboxDelivery.deliver(client, job),
      isStillSubscribed: createIsStillSubscribed(GuildModel, personalAlerts),
      recordDeadLetter: recordOutboxDeadLetter,
      onDelivered: async job => {
        if (job.kind === PERSONAL_ALERT_KIND) await personalAlerts.finish(job.channelId, requiredId(job.itemKey, "job.itemKey"));
      },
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
