"use strict";

import { AuditLogEvent } from "discord.js";
import { createStructureRestorer, recreateWebhook } from "./structureRestorer.js";
import { returnToOrder } from "./listPosition.js";
import type { OwnStructureChanges } from "./ownStructureChanges.js";
import { numberOrNull, recordOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, callMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { readAuditEntries } from "../../shared/auditLogReading.js";
import { fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { emptyProtections, RAID_SNAPSHOT_VERSION } from "../../features/anti-raid/raidSnapshotTypes.js";
import { captureSnapshot } from "../../features/protected-resources/protectedResourceTypes.js";

import type { RecoveryGuildPort } from "../../features/anti-raid/raidRecoveryRuntime.js";
import type {
  CurrentServerState,
  RaidSnapshot,
  SnapshotChannel,
  SnapshotInvite,
  SnapshotProtections,
  SnapshotRole,
  SnapshotWebhook
} from "../../features/anti-raid/raidSnapshotTypes.js";
import { tr, msg, translated } from "../../shared/language/botLanguage.js";

const RECOVERY_REASON = msg("Recovery anti-raid: resursa distrusa in incident este recreata din snapshot");

const CREATION_EVENTS = {
  channel: AuditLogEvent.ChannelCreate,
  role: AuditLogEvent.RoleCreate,
  webhook: AuditLogEvent.WebhookCreate
} as const;

type ProtectionSettings = { [Field in keyof SnapshotProtections]?: boolean } & { lockedChannelIds?: readonly string[] };
type ProtectionReader = (guildId: string) => Promise<ProtectionSettings | null>;
type ProtectionWriter = (guildId: string, field: keyof SnapshotProtections, enabled: boolean) => Promise<boolean>;

const PROTECTION_FIELDS: ReadonlyArray<keyof SnapshotProtections> = [
  "moderationGuardEnabled",
  "antiRaidEnabled",
  "antiRaidDryRunEnabled",
  "threatProtectionEnabled",
  "adProtectionEnabled",
  "newAccountAlertsEnabled"
];

function readChannels(guild: unknown): SnapshotChannel[] {
  return recordsInCollection(fieldAt(guild, "channels", "cache")).flatMap(channel => {
    const channelId = identifier(channel.id);
    if (!channelId) return [];
    const { name, channelType, parentId, position, topic, nsfw, rateLimitPerUser, bitrate, userLimit, overwrites } = captureSnapshot(channel);
    return [{
      channelId, name: name || channelId, channelType: channelType ?? 0, parentId, position, topic, nsfw, rateLimitPerUser, bitrate, userLimit, overwrites
    }];
  });
}

function readRoles(guild: unknown): SnapshotRole[] {
  return recordsInCollection(fieldAt(guild, "roles", "cache")).flatMap(role => {
    const roleId = identifier(role.id);
    if (!roleId) return [];
    const { name, permissions, position, color, hoist, mentionable } = captureSnapshot(role);
    return [{
      roleId, name: name || roleId, permissions: permissions ?? "0", position: position ?? 0, color,
      hoist: hoist === true, mentionable: mentionable === true, managed: role.managed === true
    }];
  });
}

function readProtections(settings: ProtectionSettings | null): SnapshotProtections {
  const protections = emptyProtections();
  for (const field of PROTECTION_FIELDS) protections[field] = settings?.[field] === true;
  return protections;
}

export function adaptRecoveryGuild(
  guild: unknown,
  ownChanges: OwnStructureChanges,
  readGuildSettings: ProtectionReader,
  writeProtection: ProtectionWriter,
  publish: (body: string) => Promise<unknown>
): RecoveryGuildPort | null {
  async function textChannel(channelId: string | null): Promise<unknown> {
    if (!channelId) return null;
    return callMethod(fieldAt(guild, "channels", "cache"), "get", channelId)
      ?? await asyncMethodOf(recordOf(guild).channels, "fetch")?.(channelId).catch(() => null);
  }

  const id = identifierAt(guild, "id");
  if (!id) return null;
  const reason = (): string => translated(RECOVERY_REASON);
  const restorer = createStructureRestorer(guild, ownChanges, reason);

  async function readWebhooks(): Promise<(SnapshotWebhook & { creatorId: string | null })[] | null> {
    const payload = await asyncMethodOf(guild, "fetchWebhooks")?.().catch(() => null);
    if (!payload) return null;
    return recordsInCollection(payload).flatMap(hook => {
      const webhookId = identifier(hook.id);
      if (!webhookId) return [];
      return [{
        webhookId,
        channelId: identifier(hook.channelId) ?? "",
        name: typeof hook.name === "string" ? hook.name : webhookId,
        avatar: identifier(hook.avatar),
        creatorId: identifierAt(hook.owner, "id")
      }];
    });
  }

  async function readInvites(): Promise<SnapshotInvite[] | null> {
    const payload = await asyncMethodOf(recordOf(guild).invites, "fetch")?.().catch(() => null);
    if (!payload) return null;
    return recordsInCollection(payload).flatMap(invite => {
      const code = identifier(invite.code);
      if (!code) return [];
      return [{
        code,
        channelId: identifier(invite.channelId),
        inviterId: identifier(invite.inviterId),
        maxAge: numberOrNull(invite.maxAge),
        maxUses: numberOrNull(invite.maxUses),
        temporary: invite.temporary === true
      }];
    });
  }

  return {
    id,

    async captureSnapshot(previous: RaidSnapshot | null = null): Promise<RaidSnapshot> {
      const settings = await readGuildSettings(id);
      return {
        version: RAID_SNAPSHOT_VERSION,
        capturedAt: new Date(),
        channels: readChannels(guild),
        roles: readRoles(guild),
        webhooks: (await readWebhooks())?.map(({ creatorId: _creatorId, ...webhook }) => webhook) ?? previous?.webhooks ?? [],
        invites: await readInvites() ?? previous?.invites ?? [],
        protections: readProtections(settings)
      };
    },

    async readCurrentState(): Promise<CurrentServerState> {
      const settings = await readGuildSettings(id).catch(() => null);
      const channels = readChannels(guild);
      const roles = readRoles(guild);
      const webhooks = await readWebhooks();
      return {
        channelIds: channels.map(channel => channel.channelId),
        roleIds: roles.map(role => role.roleId),
        webhookIds: webhooks?.map(webhook => webhook.webhookId) ?? null,
        ...(webhooks ? { webhooks } : {}),
        inviteCodes: (await readInvites())?.map(invite => invite.code) ?? null,
        protections: settings ? readProtections(settings) : null,
        lockedChannelIds: settings ? settings.lockedChannelIds ?? [] : null,
        channels,
        roles
      };
    },

    recreateChannel: channel => restorer.recreateChannel(channel).catch(() => null),

    async recreateRole(role) {
      const created = await restorer.recreateRole(role).catch(() => ({ roleId: null, positioned: false }));
      if (created.roleId && !created.positioned) {
        await publish(
          tr`Recovery anti-raid: rolul \`${role.name}\` a fost recreat ca \`${created.roleId}\`, dar nu a putut fi mutat la pozitia `
            + tr`${role.position} (probabil era peste rolul botului). Rolul exista si e urmarit, insa recovery-ul ramane `
            + tr`incomplet pana cand pozitia e restaurata sau ownerul decide altfel.`
        ).catch(() => undefined);
      }
      return created;
    },

    async createdByBot(kind, resourceId, since) {
      const botId = identifier(fieldAt(guild, "members", "me", "id"));
      const entries = await readAuditEntries(guild, [CREATION_EVENTS[kind]], since.getTime(), entry => entry.targetId === resourceId).catch(() => null);
      return botId && entries && entries.length > 0 ? entries.some(entry => entry.executorId === botId) : null;
    },

    restoreOrder: (kind, orderedIds) => returnToOrder(guild, kind, orderedIds, reason()),
    restoreRolePosition: restorer.returnRole,
    restoreChannel: channel => restorer.restoreChannel(channel.channelId, channel).catch(() => false),
    restoreRole: role => restorer.restoreRole(role.roleId, role).catch(() => false),
    async removeExtraResource(kind, resourceId) {
      if (kind !== "webhook") return restorer.remove(kind, resourceId).catch(() => false);
      const fetched = await asyncMethodOf(guild, "fetchWebhooks")?.().catch(() => null);
      if (!fetched) return false;
      const webhook = recordsInCollection(fetched).find(hook => hook.id === resourceId);
      if (!webhook) return true;
      const remove = asyncMethodOf(webhook, "delete");
      return remove ? remove(reason()).then(() => true, () => false) : false;
    },
    recreateWebhook: async webhook => recreateWebhook(await textChannel(webhook.channelId), webhook, reason()).catch(() => null),

    async restoreInvite(invite) {
      if (!invite.channelId) return null;
      const create = asyncMethodOf(await textChannel(invite.channelId), "createInvite");
      if (!create) return null;
      const created = await create({
        maxAge: invite.maxAge ?? 0,
        maxUses: invite.maxUses ?? 0,
        temporary: invite.temporary,
        unique: true,
        reason: reason()
      }).catch(() => null);
      return identifierAt(created, "code");
    },

    async restoreProtection(field, enabled) {
      return writeProtection(id, field, enabled);
    },

    async publish(body) {
      return publish(body);
    }
  };
}
