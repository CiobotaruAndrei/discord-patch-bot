"use strict";

import type { OutboundChannel } from "../notification-delivery/outboundChannel.js";
import { packEmbedsByBudget, embedCharCost } from "../../shared/discordEmbedChunks.js";
import { buildNotificationContent } from "../notification-templates/notificationTemplate.js";

interface EmbedBatchSendInput<E> {
  channel: OutboundChannel;
  batch: E[];
  embedOf(entry: E): unknown;
  componentsOf?(entries: readonly E[]): readonly object[];
  messageTemplate: string | null | undefined;
  roleId: string | null | undefined;
  maxEmbedsPerMessage: number;
  announcesOf(entry: E): readonly string[];
  onQueued(entries: readonly E[]): Promise<void>;
  onFailure(failed: E[], err: unknown): void;
}

export async function sendEmbedBatch<E>(input: EmbedBatchSendInput<E>): Promise<void> {
  const {
    channel, batch, embedOf, componentsOf, messageTemplate, roleId,
    maxEmbedsPerMessage, announcesOf, onQueued, onFailure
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
      await channel.send(sendPayload, { announces: [...new Set(chunk.flatMap(announcesOf))] });
    } catch (err: unknown) {
      onFailure(messageChunks.slice(ci).flat(), err);
      return;
    }
    await onQueued(chunk);
  }
}
