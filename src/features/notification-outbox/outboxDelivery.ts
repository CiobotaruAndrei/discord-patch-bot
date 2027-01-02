"use strict";

import { requiredId } from "../../shared/knownIds.js";
import { asyncMethodOf, itemsIn } from "../../shared/objectMethods.js";
import { recordOf } from "../../shared/unknownValues.js";
import { PERSONAL_ALERT_KIND } from "../../shared/notificationKinds.js";
import { errorCode, isMemberMissingError } from "../../shared/errors.js";
import type { DeliverResult, OutboxJob } from "../notification-delivery/outboxTypes.js";
import type { OutboxDiscordClient } from "../notification-delivery/outboundChannel.js";
import { sendTargetOf } from "../notification-delivery/outboundChannel.js";
import { numberFrom } from "../../shared/plainValues.js";

export type OutboxDeliveryClient = OutboxDiscordClient;

type OutboxDeliveryJob = Pick<OutboxJob, "kind" | "channelId" | "payload" | "dedupeKey" | "itemKey" | "deliveries">;

export interface PersonalAlertRecipient {
  isWaiting: (userId: string, itemKey: string) => Promise<boolean>;
  finish: (userId: string, itemKey: string) => Promise<void>;
  pause: (userId: string) => Promise<void>;
}

const UNREACHABLE_USER_CODES: ReadonlySet<number> = new Set([50007, 50278]);
const TEMPORARY_REFUSALS: ReadonlySet<number> = new Set([401, 408, 429]);

function refusedByDiscord(error: unknown): boolean {
  const status = numberFrom(recordOf(error).status);
  return status >= 400 && status < 500 && !TEMPORARY_REFUSALS.has(status);
}

interface OutboxDeliveryDeps {
  canSendEmbeds: (channel: unknown, botId: string) => boolean;
  isPermanentDiscordError: (err: unknown) => boolean;
  acquireSendSlot: () => Promise<void>;
  applyDedupeMarker: (payload: Record<string, unknown>, dedupeKey: string | undefined) => Record<string, unknown>;
  messageHasDedupeMarker: (message: unknown, marker: string) => boolean;
  outboxDedupeMarker: (dedupeKey: string) => string;
  personalAlerts: Pick<PersonalAlertRecipient, "finish" | "pause">;
  recoveryVerify: boolean;
  recoveryStrict: boolean;
  historyLimit?: number;
}

const DEFAULT_HISTORY_LIMIT = 25;

export function createOutboxDelivery(deps: OutboxDeliveryDeps) {
  const {
    canSendEmbeds, isPermanentDiscordError, acquireSendSlot,
    applyDedupeMarker, messageHasDedupeMarker, outboxDedupeMarker,
    personalAlerts, recoveryVerify, recoveryStrict, historyLimit
  } = deps;
  const limit = historyLimit ?? DEFAULT_HISTORY_LIMIT;
  const strict = recoveryStrict === true;

  async function alreadyPostedInChannel(channel: unknown, dedupeKey: string): Promise<{ found: boolean; failed: boolean }> {
    const fetchMessages = asyncMethodOf(recordOf(channel).messages, "fetch");
    if (!fetchMessages) return { found: false, failed: false };
    try {
      const list = itemsIn(await fetchMessages({ limit }));
      const marker = outboxDedupeMarker(dedupeKey);
      return { found: list.some(message => messageHasDedupeMarker(message, marker)), failed: false };
    } catch {
      return { found: false, failed: true };
    }
  }

  async function deliverPrivately(client: OutboxDeliveryClient, job: OutboxDeliveryJob): Promise<DeliverResult> {
    if (!client.users) return { ok: false, permanent: false };
    try {
      await acquireSendSlot();
      await client.users.send(job.channelId, recordOf(job.payload));
      return { ok: true };
    } catch (error: unknown) {
      if (UNREACHABLE_USER_CODES.has(numberFrom(errorCode(error)))) {
        await personalAlerts.pause(job.channelId);
        return { ok: false, permanent: true };
      }
      if (isMemberMissingError(error)) {
        await personalAlerts.finish(job.channelId, requiredId(job.itemKey, "job.itemKey"));
        return { ok: false, permanent: true };
      }
      return { ok: false, permanent: false, rejected: refusedByDiscord(error) };
    }
  }

  async function deliver(client: OutboxDeliveryClient, job: OutboxDeliveryJob): Promise<DeliverResult> {
    if (job.kind === PERSONAL_ALERT_KIND) return deliverPrivately(client, job);
    try {
      const botId = client.user?.id;
      if (!botId) return { ok: false, permanent: false };
      const fetched = await client.channels.fetch(job.channelId);
      const channel = fetched ? sendTargetOf(fetched) : null;
      if (!fetched || !canSendEmbeds(fetched, botId) || !channel) return { ok: false, permanent: true };

      const dedupeKey = job.dedupeKey;
      if (recoveryVerify && dedupeKey && (job.deliveries ?? 0) > 1) {
        const check = await alreadyPostedInChannel(fetched, dedupeKey);
        if (check.found) return { ok: true, recoveryFetched: true, recoveryDuplicate: true };
        if (check.failed && strict) return { ok: false, permanent: false, recoveryFailed: true };
        const payload = applyDedupeMarker(recordOf(job.payload), dedupeKey);
        await acquireSendSlot();
        await channel.send(payload);
        return { ok: true, recoveryFetched: !check.failed, recoveryFailed: check.failed, recoveryMarkerMissing: !check.failed };
      }

      const content = recordOf(job.payload);
      const payload = recoveryVerify ? applyDedupeMarker(content, job.dedupeKey ?? undefined) : content;
      await acquireSendSlot();
      await channel.send(payload);
      return { ok: true };
    } catch (err) {
      return { ok: false, permanent: isPermanentDiscordError(err), rejected: refusedByDiscord(err) };
    }
  }

  return { deliver };
}
