"use strict";

import { AuditLogEvent } from "discord.js";
import { recordOf, textOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, hasMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { findChangeAuthor } from "../../shared/changeAuthor.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { webhookAvatarUrl } from "../../features/anti-raid/raidSnapshotTypes.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";

import type { WebhookBaselineChannel, WebhookGuardChannel } from "../../features/webhook-guard/webhookGuardRuntime.js";
import type { WebhookChange, WebhookSnapshotEntry } from "../../features/webhook-guard/webhookGuardTypes.js";

const AUDIT_EVENT_BY_KIND: Readonly<Record<WebhookChange["kind"], number>> = {
  create: AuditLogEvent.WebhookCreate,
  update: AuditLogEvent.WebhookUpdate,
  delete: AuditLogEvent.WebhookDelete
};

function webhookEntry(hook: Record<string, unknown>, channelId: string): WebhookSnapshotEntry[] {
  const id = identifier(hook.id);
  if (!id) return [];
  return [{
    webhookId: id,
    channelId,
    name: textOf(hook.name),
    avatar: identifier(hook.avatar),
    creatorId: identifierAt(hook.owner, "id")
  }];
}

export async function readGuildWebhookBaseline(guild: unknown): Promise<WebhookBaselineChannel[] | null> {
  const fetchWebhooks = asyncMethodOf(guild, "fetchWebhooks");
  if (!fetchWebhooks) return null;
  const payload = await fetchWebhooks().catch(() => null);
  if (payload === null) return null;
  const hooks = recordsInCollection(payload);
  return recordsInCollection(fieldAt(guild, "channels", "cache")).flatMap(channel => {
    const channelId = identifier(channel.id);
    if (!channelId || !hasMethod(channel, "fetchWebhooks")) return [];
    return [{
      channelId,
      entries: hooks.filter(hook => hook.channelId === channelId).flatMap(hook => webhookEntry(hook, channelId))
    }];
  });
}

export function adaptWebhookGuardChannel(
  channel: unknown,
  now: () => number = Date.now,
  wait?: (ms: number) => Promise<void>
): WebhookGuardChannel | null {
  const { guild } = recordOf(channel);
  const guildId = identifierAt(guild, "id");
  const channelId = identifierAt(channel, "id");
  if (!guildId || !channelId) return null;
  const eventTime = now();

  const webhookById = new Map<string, Record<string, unknown>>();

  async function listWebhooks(target: string): Promise<WebhookSnapshotEntry[]> {
    const payload = await asyncMethodOf(channel, "fetchWebhooks")?.();
    webhookById.clear();
    return recordsInCollection(payload).flatMap(hook => {
      const entries = webhookEntry(hook, target);
      for (const entry of entries) webhookById.set(entry.webhookId, hook);
      return entries;
    });
  }

  return {
    guildId,
    channelId,
    channelName: identifierAt(channel, "name") ?? channelId,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId: identifier(fieldAt(guild, "members", "me", "id")),
    get botHighestRolePosition() { return botHighestRolePosition(guild); },
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    listWebhooks: () => listWebhooks(channelId),
    async findAuditActor({ kind, webhookId }) {
      const author = await findChangeAuthor({
        guild, types: [AUDIT_EVENT_BY_KIND[kind]], eventTime, wait, concerns: entry => entry.targetId === webhookId
      });
      return author?.executorId ?? null;
    },
    async deleteWebhook(webhookId, reason) {
      const remove = asyncMethodOf(webhookById.get(webhookId), "delete");
      if (!remove) throw new Error(`Webhook-ul ${webhookId} nu poate fi sters.`);
      await remove(reason);
    },
    async editWebhook(webhookId, patch, reason) {
      const edit = asyncMethodOf(webhookById.get(webhookId), "edit");
      if (!edit) throw new Error(`Webhook-ul ${webhookId} nu poate fi restaurat.`);
      const avatar = webhookAvatarUrl(webhookId, patch.avatar);
      await edit({ name: patch.name, avatar, reason }).catch(async (error: unknown) => {
        if (!avatar) throw error;
        await edit({ name: patch.name, avatar: null, reason });
      });
    },
    async recreateWebhook(entry, reason) {
      const create = asyncMethodOf(channel, "createWebhook");
      if (!create) return null;
      const name = entry.name || "webhook";
      const avatar = webhookAvatarUrl(entry.webhookId, entry.avatar);
      const created = await create({ name, avatar, reason }).catch((error: unknown) => {
        if (!avatar) throw error;
        return create({ name, reason });
      });
      return identifierAt(created, "id");
    },
    async resolveActor(actorId) {
      return resolveSanctionActor(guild, actorId);
    }
  };
}
