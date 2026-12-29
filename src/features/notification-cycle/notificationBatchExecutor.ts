"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import { errorCode } from "../../shared/errors.js";
import type { OutboundChannel } from "../notification-delivery/outboundChannel.js";
import { packEmbedsByBudget, embedCharCost } from "../../shared/discordEmbedChunks.js";
import { buildNotificationContent } from "../notification-templates/notificationTemplate.js";
import { rollbackOrReport, type ReportRollbackFailure, type RollbackFailureContext } from "../notification-delivery/rollbackReporter.js";
import { tr } from "../../shared/language/botLanguage.js";

interface EmbedBatchSendInput<E> {
  channel: OutboundChannel;
  batch: E[];
  embedOf(entry: E): unknown;
  componentsOf?(entries: readonly E[]): readonly object[];
  messageTemplate: string | null | undefined;
  roleId: string | null | undefined;
  maxEmbedsPerMessage: number;
  sendDelayMs: number;
  sleepIfPositive(ms: number): Promise<void>;
  isPermanentDiscordError(err: unknown): boolean;
  transientErrorMessage(err: unknown): string;
  rollbackEntry(entry: E): Promise<unknown>;
  rollbackFailureContext(entry: E): RollbackFailureContext;
  reportRollbackFailure?: ReportRollbackFailure;
  logger: LoggerFunction;
  onPermanentError(reason: string): Promise<void>;
  onTransientFailure(failed: E[], err: unknown): void;
}

export async function sendEmbedBatch<E>(input: EmbedBatchSendInput<E>): Promise<void> {
  const {
    channel, batch, embedOf, componentsOf, messageTemplate, roleId,
    maxEmbedsPerMessage, sendDelayMs, sleepIfPositive,
    isPermanentDiscordError, transientErrorMessage,
    rollbackEntry, rollbackFailureContext, reportRollbackFailure, logger, onPermanentError, onTransientFailure
  } = input;
  const messageChunks = packEmbedsByBudget(batch, entry => embedCharCost(embedOf(entry)), { maxCount: maxEmbedsPerMessage });
  for (let ci = 0; ci < messageChunks.length; ci++) {
    const chunk = messageChunks[ci];
    const sendPayload: Record<string, unknown> = { embeds: chunk.map(embedOf) };
    const components = componentsOf?.(chunk) ?? [];
    if (components.length) sendPayload.components = components;
    if (ci === 0) {
      Object.assign(sendPayload, buildNotificationContent(messageTemplate, { count: batch.length }, roleId || null));
    }
    try {
      await channel.send(sendPayload);
      await sleepIfPositive(sendDelayMs);
    } catch (err: unknown) {
      const failed = messageChunks.slice(ci).reduce<E[]>((acc, c) => { for (const entry of c) acc.push(entry); return acc; }, []);
      for (const entry of failed) {
        await rollbackOrReport(() => rollbackEntry(entry), logger, rollbackFailureContext(entry), reportRollbackFailure);
      }
      if (isPermanentDiscordError(err)) {
        await onPermanentError(tr`Discord cod ${errorCode(err)}: ${transientErrorMessage(err)}`);
        return;
      }
      onTransientFailure(failed, err);
      return;
    }
  }
}
