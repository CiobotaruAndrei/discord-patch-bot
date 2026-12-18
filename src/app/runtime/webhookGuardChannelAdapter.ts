"use strict";

import { recordOf, textOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, recordsInCollection } from "../../shared/objectMethods.js";
import { auditEntriesIn, botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";

import type { WebhookGuardChannel } from "../../features/command-security/webhookGuardRuntime.js";
import type { WebhookSnapshotEntry } from "../../features/command-security/webhookGuardTypes.js";

const AUDIT_WINDOW_MS = 60_000;
const AUDIT_RETRY_DELAYS_MS = [0, 1_000, 2_000] as const;
const WEBHOOK_AUDIT_EVENTS = [50, 51, 52];
const MAX_PROCESSED_AUDIT_ENTRIES = 500;
const processedWebhookAuditEntries = new Set<string>();

export function adaptWebhookGuardChannel(
  channel: unknown,
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))
): WebhookGuardChannel | null {
  const { guild } = recordOf(channel);
  const guildId = identifierAt(guild, "id");
  const channelId = identifierAt(channel, "id");
  if (!guildId || !channelId) return null;

  const webhookById = new Map<string, Record<string, unknown>>();

  async function listWebhooks(target: string): Promise<WebhookSnapshotEntry[]> {
    const payload = await asyncMethodOf(channel, "fetchWebhooks")?.();
    webhookById.clear();
    return recordsInCollection(payload).flatMap(hook => {
      const id = identifier(hook.id);
      if (!id) return [];
      webhookById.set(id, hook);
      return [{
        webhookId: id,
        channelId: target,
        name: textOf(hook.name),
        avatar: identifier(hook.avatar),
        creatorId: identifierAt(hook.owner, "id")
      }];
    });
  }

  return {
    guildId,
    channelId,
    channelName: identifierAt(channel, "name") ?? channelId,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId: identifier(fieldAt(guild, "members", "me", "id")),
    botHighestRolePosition: botHighestRolePosition(guild),
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    listWebhooks: () => listWebhooks(channelId),
    async findAuditActor(targetWebhookIds) {
      const fetchAuditLogs = asyncMethodOf(guild, "fetchAuditLogs");
      if (!fetchAuditLogs) return null;
      const targetSet = targetWebhookIds && targetWebhookIds.length > 0 ? new Set(targetWebhookIds) : null;
      for (const delayMs of AUDIT_RETRY_DELAYS_MS) {
        if (delayMs > 0) await wait(delayMs);
        const cutoff = now() - AUDIT_WINDOW_MS;
        const candidates: Array<{ id: string | null; executorId: string; createdTimestamp: number }> = [];
        for (const type of WEBHOOK_AUDIT_EVENTS) {
          const payload = await fetchAuditLogs({ type, limit: 6 }).catch(() => null);
          for (const entry of auditEntriesIn(payload)) {
            if (!entry.executorId || entry.createdTimestamp < cutoff) continue;
            if (targetSet && entry.targetId !== null && !targetSet.has(entry.targetId)) continue;
            if (entry.id !== null && processedWebhookAuditEntries.has(entry.id)) continue;
            candidates.push({ id: entry.id, executorId: entry.executorId, createdTimestamp: entry.createdTimestamp });
          }
        }
        candidates.sort((left, right) => right.createdTimestamp - left.createdTimestamp);
        if (candidates.length > 0) {
          const chosen = candidates[0];
          if (chosen.id !== null) {
            if (processedWebhookAuditEntries.size >= MAX_PROCESSED_AUDIT_ENTRIES) processedWebhookAuditEntries.clear();
            processedWebhookAuditEntries.add(chosen.id);
          }
          return chosen.executorId;
        }
      }
      return null;
    },
    async deleteWebhook(webhookId, reason) {
      const remove = asyncMethodOf(webhookById.get(webhookId), "delete");
      if (!remove) throw new Error(`Webhook-ul ${webhookId} nu poate fi sters.`);
      await remove(reason);
    },
    async editWebhook(webhookId, patch, reason) {
      const edit = asyncMethodOf(webhookById.get(webhookId), "edit");
      if (!edit) throw new Error(`Webhook-ul ${webhookId} nu poate fi restaurat.`);
      await edit({ name: patch.name, avatar: patch.avatar }, reason);
    },
    async recreateWebhook(entry, reason) {
      const create = asyncMethodOf(channel, "createWebhook");
      return create ? identifierAt(await create({ name: entry.name || "webhook", avatar: entry.avatar, reason }), "id") : null;
    },
    async resolveActor(actorId) {
      return resolveSanctionActor(guild, actorId);
    }
  };
}
