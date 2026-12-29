"use strict";

import { returnChannelToPlace } from "./listPosition.js";
import type { OwnStructureChanges } from "./ownStructureChanges.js";
import { booleanOrNull, numberOrNull, recordOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, callMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { emptyProtections, RAID_SNAPSHOT_VERSION, webhookAvatarUrl } from "../../features/anti-raid/raidSnapshotTypes.js";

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
  const snapshot: SnapshotChannel[] = [];
  for (const channel of recordsInCollection(fieldAt(guild, "channels", "cache"))) {
    const channelId = identifier(channel.id);
    if (!channelId) continue;
    snapshot.push({
      channelId,
      name: typeof channel.name === "string" ? channel.name : channelId,
      channelType: numberOrNull(channel.type) ?? 0,
      parentId: identifier(channel.parentId),
      position: numberOrNull(channel.rawPosition) ?? numberOrNull(channel.position),
      topic: identifier(channel.topic),
      nsfw: booleanOrNull(channel.nsfw),
      rateLimitPerUser: numberOrNull(channel.rateLimitPerUser),
      bitrate: numberOrNull(channel.bitrate),
      userLimit: numberOrNull(channel.userLimit),
      overwrites: recordsInCollection(recordOf(channel.permissionOverwrites).cache).flatMap(overwrite => {
        const id = identifier(overwrite.id);
        if (!id) return [];
        return [{
          id,
          type: numberOrNull(overwrite.type) ?? 0,
          allow: String(recordOf(overwrite.allow).bitfield ?? "0"),
          deny: String(recordOf(overwrite.deny).bitfield ?? "0")
        }];
      })
    });
  }
  return snapshot;
}

function voicePayload(channel: SnapshotChannel): Record<string, number> {
  const payload: Record<string, number> = {};
  if (typeof channel.bitrate === "number") payload.bitrate = channel.bitrate;
  if (typeof channel.userLimit === "number") payload.userLimit = channel.userLimit;
  return payload;
}

function readRoles(guild: unknown): SnapshotRole[] {
  const snapshot: SnapshotRole[] = [];
  for (const role of recordsInCollection(fieldAt(guild, "roles", "cache"))) {
    const roleId = identifier(role.id);
    if (!roleId) continue;
    snapshot.push({
      roleId,
      name: typeof role.name === "string" ? role.name : roleId,
      permissions: String(recordOf(role.permissions).bitfield ?? "0"),
      position: numberOrNull(role.position) ?? 0,
      color: numberOrNull(role.color),
      hoist: role.hoist === true,
      mentionable: role.mentionable === true,
      managed: role.managed === true
    });
  }
  return snapshot;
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

  function liveRole(roleId: string): unknown {
    return recordsInCollection(fieldAt(guild, "roles", "cache")).find(role => role.id === roleId);
  }

  const id = identifierAt(guild, "id");
  if (!id) return null;

  async function readWebhooks(): Promise<SnapshotWebhook[] | null> {
    const payload = await asyncMethodOf(guild, "fetchWebhooks")?.().catch(() => null);
    if (!payload) return null;
    return recordsInCollection(payload).flatMap(hook => {
      const webhookId = identifier(hook.id);
      if (!webhookId) return [];
      return [{
        webhookId,
        channelId: identifier(hook.channelId) ?? "",
        name: typeof hook.name === "string" ? hook.name : webhookId,
        avatar: identifier(hook.avatar)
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
        webhooks: await readWebhooks() ?? previous?.webhooks ?? [],
        invites: await readInvites() ?? previous?.invites ?? [],
        protections: readProtections(settings)
      };
    },

    async readCurrentState(): Promise<CurrentServerState> {
      const settings = await readGuildSettings(id).catch(() => null);
      const channels = readChannels(guild);
      const roles = readRoles(guild);
      return {
        channelIds: channels.map(channel => channel.channelId),
        roleIds: roles.map(role => role.roleId),
        webhookIds: (await readWebhooks())?.map(webhook => webhook.webhookId) ?? null,
        inviteCodes: (await readInvites())?.map(invite => invite.code) ?? null,
        protections: settings ? readProtections(settings) : null,
        lockedChannelIds: settings ? settings.lockedChannelIds ?? [] : null,
        channels,
        roles
      };
    },

    async recreateChannel(channel) {
      const create = asyncMethodOf(recordOf(guild).channels, "create");
      if (!create) return null;
      const payload: Record<string, unknown> = {
        name: channel.name,
        type: channel.channelType,
        permissionOverwrites: channel.overwrites.map(overwrite => ({
          id: overwrite.id,
          type: overwrite.type,
          allow: BigInt(overwrite.allow),
          deny: BigInt(overwrite.deny)
        })),
        ...voicePayload(channel),
        reason: translated(RECOVERY_REASON)
      };
      if (channel.parentId !== null) payload.parent = channel.parentId;
      if (channel.position !== null) payload.position = channel.position;
      if (channel.topic !== null) payload.topic = channel.topic;
      if (channel.nsfw !== null) payload.nsfw = channel.nsfw;
      if (channel.rateLimitPerUser !== null) payload.rateLimitPerUser = channel.rateLimitPerUser;
      const channelId = identifierAt(await create(payload).catch(() => null), "id");
      if (channelId) ownChanges.remember("channelCreate", channelId);
      return channelId;
    },

    async recreateRole(role) {
      const create = asyncMethodOf(recordOf(guild).roles, "create");
      if (!create) return { roleId: null, positioned: false };
      const created = await create({
        name: role.name,
        permissions: BigInt(role.permissions),
        colors: role.color === null ? undefined : { primaryColor: role.color },
        hoist: role.hoist,
        mentionable: role.mentionable,
        reason: translated(RECOVERY_REASON)
      }).catch(() => null);

      const roleId = identifierAt(created, "id");
      if (!roleId) return { roleId: null, positioned: false };
      ownChanges.remember("roleCreate", roleId);

      const setPosition = asyncMethodOf(created, "setPosition");
      const positioned = setPosition ? await setPosition(role.position).then(() => true).catch(() => false) : false;
      if (!positioned) {
        await publish(
          tr`Recovery anti-raid: rolul \`${role.name}\` a fost recreat ca \`${roleId}\`, dar nu a putut fi mutat la pozitia `
            + tr`${role.position} (probabil era peste rolul botului). Rolul exista si e urmarit, insa recovery-ul ramane `
            + tr`incomplet pana cand pozitia e restaurata sau ownerul decide altfel.`
        ).catch(() => undefined);
      }
      return { roleId, positioned };
    },

    async restoreRolePosition(roleId, position) {
      const setPosition = asyncMethodOf(liveRole(roleId), "setPosition");
      if (!setPosition) return false;
      return setPosition(position).then(() => true).catch(() => false);
    },

    async restoreChannel(channel) {
      const edit = asyncMethodOf(callMethod(fieldAt(guild, "channels", "cache"), "get", channel.channelId), "edit");
      if (!edit) return false;
      const payload: Record<string, unknown> = {
        name: channel.name,
        parent: channel.parentId,
        topic: channel.topic,
        nsfw: channel.nsfw,
        rateLimitPerUser: channel.rateLimitPerUser,
        ...voicePayload(channel),
        permissionOverwrites: channel.overwrites.map(overwrite => ({
          id: overwrite.id,
          type: overwrite.type,
          allow: BigInt(overwrite.allow),
          deny: BigInt(overwrite.deny)
        })),
        reason: translated(RECOVERY_REASON)
      };
      if (channel.channelType !== null) payload.type = channel.channelType;
      const edited = await edit(payload).then(() => true).catch(() => false);
      return edited && returnChannelToPlace(guild, channel.channelId, channel.position, translated(RECOVERY_REASON));
    },

    async restoreRole(role) {
      const live = liveRole(role.roleId);
      const edit = asyncMethodOf(live, "edit");
      if (!edit) return false;
      const edited = await edit({
        name: role.name,
        permissions: BigInt(role.permissions),
        colors: role.color === null ? undefined : { primaryColor: role.color },
        hoist: role.hoist,
        mentionable: role.mentionable,
        reason: translated(RECOVERY_REASON)
      }).then(() => true).catch(() => false);
      if (!edited) return false;

      const setPosition = asyncMethodOf(live, "setPosition");
      if (!setPosition) return false;
      return setPosition(role.position).then(() => true).catch(() => false);
    },

    async removeExtraResource(kind, resourceId) {
      const live = kind === "role"
        ? liveRole(resourceId)
        : callMethod(fieldAt(guild, "channels", "cache"), "get", resourceId);
      const remove = asyncMethodOf(live, "delete");
      if (!remove) return false;
      return remove(translated(RECOVERY_REASON)).then(() => true).catch(() => false);
    },

    async recreateWebhook(webhook) {
      const create = asyncMethodOf(await textChannel(webhook.channelId), "createWebhook");
      if (!create) return null;
      const avatar = webhookAvatarUrl(webhook.webhookId, webhook.avatar);
      const created = await create({ name: webhook.name || "webhook", avatar: avatar ?? undefined, reason: translated(RECOVERY_REASON) }).catch(() => avatar
        ? create({ name: webhook.name || "webhook", reason: translated(RECOVERY_REASON) }).catch(() => null)
        : null);
      return identifierAt(created, "id");
    },

    async restoreInvite(invite) {
      if (!invite.channelId) return null;
      const create = asyncMethodOf(await textChannel(invite.channelId), "createInvite");
      if (!create) return null;
      const created = await create({
        maxAge: invite.maxAge ?? 0,
        maxUses: invite.maxUses ?? 0,
        temporary: invite.temporary,
        unique: true,
        reason: translated(RECOVERY_REASON)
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
