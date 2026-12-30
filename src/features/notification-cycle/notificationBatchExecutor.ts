"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import type { OutboundChannel } from "../notification-delivery/outboundChannel.js";
import { packEmbedsByBudget, embedCharCost } from "../../shared/discordEmbedChunks.js";
import { buildNotificationContent } from "../notification-templates/notificationTemplate.js";
import { rollbackOrReport, type ReportRollbackFailure, type RollbackFailureContext } from "../notification-delivery/rollbackReporter.js";

interface EmbedBatchSendInput<E> {
  channel: OutboundChannel;
  batch: E[];
  embedOf(entry: E): unknown;
  componentsOf?(entries: readonly E[]): readonly object[];
  messageTemplate: string | null | undefined;
  roleId: string | null | undefined;
  maxEmbedsPerMessage: number;
  rollbackEntry(entry: E): Promise<unknown>;
  rollbackFailureContext(entry: E): RollbackFailureContext;
  reportRollbackFailure?: ReportRollbackFailure;
  logger: LoggerFunction;
  onFailure(failed: E[], err: unknown): void;
}

export async function sendEmbedBatch<E>(input: EmbedBatchSendInput<E>): Promise<void> {
  const {
    channel, batch, embedOf, componentsOf, messageTemplate, roleId,
    maxEmbedsPerMessage, rollbackEntry, rollbackFailureContext, reportRollbackFailure, logger, onFailure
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
    } catch (err: unknown) {
      const failed = messageChunks.slice(ci).reduce<E[]>((acc, c) => { for (const entry of c) acc.push(entry); return acc; }, []);
      for (const entry of failed) {
        await rollbackOrReport(() => rollbackEntry(entry), logger, rollbackFailureContext(entry), reportRollbackFailure);
      }
      onFailure(failed, err);
      return;
    }
  }
}
