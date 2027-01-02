"use strict";

import { type FailureLog } from "../../shared/failureLog.js";
import { AuditLogEvent } from "discord.js";
import { timeNow } from "../../shared/clock.js";
import { recordOf, textOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, hasMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { mayHaveSet, sameAuditValue, type AuditEntry } from "../../shared/auditLogReading.js";
import { findChangeAuthor, findMissedChangeAuthor, foundAuthor, type ChangeAuthorSearch, type MissedChangeSearch } from "../../shared/changeAuthor.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { webhookAvatarUrl } from "../../features/anti-raid/raidSnapshotTypes.js";
import type { ChangeTracker } from "../../features/change-review/handledChanges.js";
import { recreateWebhook } from "./structureRestorer.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";

import type { WebhookBaselineChannel, WebhookGuardChannel } from "../../features/webhook-guard/webhookGuardRuntime.js";
import type { WebhookChange, WebhookSnapshotEntry } from "../../features/webhook-guard/webhookGuardTypes.js";

const AUDIT_EVENTS_BY_KIND: Readonly<Record<WebhookChange["kind"], readonly number[]>> = {
  create: [AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookUpdate],
  update: [AuditLogEvent.WebhookUpdate],
  delete: [AuditLogEvent.WebhookDelete, AuditLogEvent.WebhookUpdate]
};

function mayHaveCausedWebhookChange(entry: AuditEntry, { kind, previous, current }: Pick<WebhookChange, "kind"> & Partial<WebhookChange>, channelId: string): boolean {
  if (kind !== "update") {
    const place = entry.changes?.findLast(change => change.key === "channel_id");
    if (place) return place[kind === "create" ? "new" : "old"] === channelId;
    return entry.type !== AuditLogEvent.WebhookUpdate;
  }
  if (!previous || !current) return true;
  const expected = new Map<string, (value: unknown) => boolean>();
  if (previous.name !== current.name) expected.set("name", value => sameAuditValue(value, current.name));
  if (previous.avatar !== current.avatar) expected.set("avatar_hash", value => sameAuditValue(value, current.avatar));
  return mayHaveSet(entry, expected);
}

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

export async function readGuildWebhookBaseline(guild: unknown, failures: FailureLog): Promise<WebhookBaselineChannel[] | null> {
  const fetchWebhooks = asyncMethodOf(guild, "fetchWebhooks");
  if (!fetchWebhooks) return null;
  const payload = await fetchWebhooks().catch(failures.instead("fetchWebhooks", null, identifierAt(guild, "id")));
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

interface WebhookReviewScope {
  tracker?: ChangeTracker | undefined;
  missed?: MissedChangeSearch;
}

export function adaptWebhookGuardChannel(
  channel: unknown,
  now: () => number = timeNow,
  wait?: (ms: number) => Promise<void>,
  { tracker, missed }: WebhookReviewScope = {}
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
    reviewsMissedChange: missed !== undefined,
    channelName: identifierAt(channel, "name") ?? channelId,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId: identifier(fieldAt(guild, "members", "me", "id")),
    get botHighestRolePosition() { return botHighestRolePosition(guild); },
    everyoneRoleId: everyoneRoleId(guild),
    listWebhooks: () => listWebhooks(channelId),
    async findAuditActor(change) {
      const search: ChangeAuthorSearch = {
        guild, types: AUDIT_EVENTS_BY_KIND[change.kind], eventTime, wait,
        concerns: (entry: AuditEntry) => entry.targetId === change.webhookId && mayHaveCausedWebhookChange(entry, change, channelId)
      };
      const author = missed ? await findMissedChangeAuthor(search, missed) : foundAuthor(await findChangeAuthor(search));
      tracker?.found(author?.entryId ?? null);
      return author;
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
    recreateWebhook: (entry, reason) => recreateWebhook(channel, entry, reason),
    async resolveActor(actorId) {
      return resolveSanctionActor(guild, actorId);
    }
  };
}
