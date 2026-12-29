"use strict";

import { asyncMethodOf, itemsIn } from "../../shared/objectMethods.js";
import { recordOf } from "../../shared/unknownValues.js";
interface OutboxDeliveryJob {
  channelId: string;
  payload: unknown;
  dedupeKey?: string;
  deliveries?: number;
  recoveryVerify?: boolean;
}

import type { OutboxDiscordClient } from "../notification-delivery/outboundChannel.js";
import { sendTargetOf } from "../notification-delivery/outboundChannel.js";

export type OutboxDeliveryClient = OutboxDiscordClient;

type OutboxDeliveryResult =
  | { ok: true; recoveryFetched?: boolean; recoveryDuplicate?: boolean; recoveryFailed?: boolean; recoveryMarkerMissing?: boolean }
  | { ok: false; permanent: boolean; recoveryFailed?: boolean };

interface OutboxDeliveryDeps {
  canSendEmbeds: (channel: unknown, botId: string) => boolean;
  isPermanentDiscordError: (err: unknown) => boolean;
  acquireSendSlot: () => Promise<void>;
  applyDedupeMarker: (payload: unknown, dedupeKey: string | undefined) => unknown;
  messageHasDedupeMarker: (message: unknown, marker: string) => boolean;
  outboxDedupeMarker: (dedupeKey: string) => string;
  recoveryVerify: boolean;
  recoveryStrict?: boolean;
  historyLimit?: number;
}

const DEFAULT_HISTORY_LIMIT = 25;

export function createOutboxDelivery(deps: OutboxDeliveryDeps) {
  const {
    canSendEmbeds, isPermanentDiscordError, acquireSendSlot,
    applyDedupeMarker, messageHasDedupeMarker, outboxDedupeMarker,
    recoveryVerify: globalRecoveryVerify, recoveryStrict, historyLimit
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

  async function deliver(client: OutboxDeliveryClient, job: OutboxDeliveryJob): Promise<OutboxDeliveryResult> {
    const verify = job.recoveryVerify ?? globalRecoveryVerify;
    try {
      const botId = client.user?.id;
      if (!botId) return { ok: false, permanent: false };
      const fetched = await client.channels.fetch(job.channelId);
      const channel = fetched ? sendTargetOf(fetched) : null;
      if (!fetched || !canSendEmbeds(fetched, botId) || !channel) return { ok: false, permanent: true };

      const dedupeKey = job.dedupeKey;
      if (verify && dedupeKey && (job.deliveries ?? 0) > 1) {
        const check = await alreadyPostedInChannel(fetched, dedupeKey);
        if (check.found) return { ok: true, recoveryFetched: true, recoveryDuplicate: true };
        if (check.failed && strict) return { ok: false, permanent: false, recoveryFailed: true };
        const payload = applyDedupeMarker(job.payload, dedupeKey);
        await acquireSendSlot();
        await channel.send(payload);
        return { ok: true, recoveryFetched: !check.failed, recoveryFailed: check.failed, recoveryMarkerMissing: !check.failed };
      }

      const payload = verify ? applyDedupeMarker(job.payload, job.dedupeKey) : job.payload;
      await acquireSendSlot();
      await channel.send(payload);
      return { ok: true };
    } catch (err) {
      return { ok: false, permanent: isPermanentDiscordError(err) };
    }
  }

  return { deliver };
}
