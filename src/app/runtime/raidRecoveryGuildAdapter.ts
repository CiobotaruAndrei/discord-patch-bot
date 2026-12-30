"use strict";

import { type FailureLog } from "../../shared/failureLog.js";
import { AuditLogEvent } from "discord.js";
import { dateNow } from "../../shared/clock.js";
import { createStructureRestorer, recreateWebhook } from "./structureRestorer.js";
import { unlessTemporary } from "../../shared/errors.js";
import { returnToOrder } from "./listPosition.js";
import type { OwnStructureChanges } from "./ownStructureChanges.js";
import { numberOrNull, recordOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, callMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { readAuditEntries } from "../../shared/auditLogReading.js";
import { fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { emptyProtections, RAID_SNAPSHOT_VERSION } from "../../features/anti-raid/raidSnapshotTypes.js";
import { snapshotChannel, snapshotRole } from "../../features/anti-raid/permittedChanges.js";
import { captureSnapshot } from "../../features/resource-state/resourceState.js";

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

async function currentResources(guild: unknown, kind: "channels" | "roles", whenRefused: (error: unknown) => null): Promise<Record<string, unknown>[]> {
  const manager = fieldAt(guild, kind);
  const fetched = await asyncMethodOf(manager, "fetch")?.().catch(whenRefused);
  return recordsInCollection(fetched ?? recordOf(manager).cache);
}

async function readChannels(guild: unknown, whenRefused: (error: unknown) => null): Promise<SnapshotChannel[]> {
  return (await currentResources(guild, "channels", whenRefused)).flatMap(channel => {
    const channelId = identifier(channel.id);
    if (!channelId || callMethod(channel, "isThread") === true) return [];
    return [snapshotChannel(channelId, captureSnapshot(channel))];
  });
}

async function readRoles(guild: unknown, whenRefused: (error: unknown) => null): Promise<SnapshotRole[]> {
  return (await currentResources(guild, "roles", whenRefused)).flatMap(role => {
    const roleId = identifier(role.id);
    if (!roleId) return [];
    return [snapshotRole(roleId, captureSnapshot(role), role.managed === true)];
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
  publish: (body: string) => Promise<unknown>,
  failures: FailureLog
): RecoveryGuildPort | null {
  async function textChannel(channelId: string | null): Promise<unknown> {
    if (!channelId) return null;
    return callMethod(fieldAt(guild, "channels", "cache"), "get", channelId)
      ?? await asyncMethodOf(recordOf(guild).channels, "fetch")?.(channelId).catch(unlessTemporary(null));
  }

  const id = identifierAt(guild, "id");
  if (!id) return null;
  const reason = (): string => translated(RECOVERY_REASON);
  const restorer = createStructureRestorer(guild, ownChanges, reason, failures);

  async function readWebhooks(whenRefused: (error: unknown) => null): Promise<(SnapshotWebhook & { creatorId: string | null })[] | null> {
    const payload = await asyncMethodOf(guild, "fetchWebhooks")?.().catch(whenRefused);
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

  async function readInvites(whenRefused: (error: unknown) => null): Promise<SnapshotInvite[] | null> {
    const payload = await asyncMethodOf(recordOf(guild).invites, "fetch")?.().catch(whenRefused);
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
        capturedAt: dateNow(),
        channels: await readChannels(guild, () => null),
        roles: await readRoles(guild, () => null),
        webhooks: (await readWebhooks(() => null))?.map(({ creatorId: _creatorId, ...webhook }) => webhook) ?? previous?.webhooks ?? [],
        invites: await readInvites(() => null) ?? previous?.invites ?? [],
        protections: readProtections(settings)
      };
    },

    async readCurrentState(): Promise<CurrentServerState> {
      const settings = await readGuildSettings(id);
      const channels = await readChannels(guild, unlessTemporary(null));
      const roles = await readRoles(guild, unlessTemporary(null));
      const webhooks = await readWebhooks(unlessTemporary(null));
      return {
        channelIds: channels.map(channel => channel.channelId),
        roleIds: roles.map(role => role.roleId),
        webhookIds: webhooks?.map(webhook => webhook.webhookId) ?? null,
        ...(webhooks ? { webhooks } : {}),
        inviteCodes: (await readInvites(unlessTemporary(null)))?.map(invite => invite.code) ?? null,
        protections: settings ? readProtections(settings) : null,
        lockedChannelIds: settings ? settings.lockedChannelIds ?? [] : null,
        channels,
        roles
      };
    },

    recreateChannel: channel => restorer.recreateChannel(channel).catch(unlessTemporary(null)),

    async recreateRole(role) {
      const created = await restorer.recreateRole(role).catch(unlessTemporary({ roleId: null, positioned: false }));
      if (created.roleId && !created.positioned) {
        await publish(
          tr`Recovery anti-raid: rolul \`${role.name}\` a fost recreat ca \`${created.roleId}\`, dar nu a putut fi mutat la pozitia `
            + tr`${role.position} (probabil era peste rolul botului). Rolul exista si e urmarit, insa recovery-ul ramane `
            + tr`incomplet pana cand pozitia e restaurata sau ownerul decide altfel.`
        ).catch(failures.instead("publish", undefined, id));
      }
      return created;
    },

    async createdByParticipant(kind, resourceId, since, participantIds) {
      const entries = await readAuditEntries(guild, [CREATION_EVENTS[kind]], since.getTime(), entry => entry.targetId === resourceId).catch(unlessTemporary(null));
      return entries?.some(entry => entry.executorId !== null && participantIds.includes(entry.executorId)) === true;
    },

    async createdByBot(kind, resourceId, since) {
      const botId = identifier(fieldAt(guild, "members", "me", "id"));
      const entries = await readAuditEntries(guild, [CREATION_EVENTS[kind]], since.getTime(), entry => entry.targetId === resourceId).catch(failures.instead("readAuditEntries", null, id));
      return botId && entries && entries.length > 0 ? entries.some(entry => entry.executorId === botId) : null;
    },

    restoreOrder: (kind, orderedIds) => returnToOrder(guild, kind, orderedIds, reason()),
    restoreRolePosition: restorer.returnRole,
    restoreChannel: channel => restorer.restoreChannel(channel.channelId, channel).catch(unlessTemporary(false)),
    restoreRole: role => restorer.restoreRole(role.roleId, role).catch(unlessTemporary(false)),
    async removeExtraResource(kind, resourceId) {
      if (kind !== "webhook") return restorer.remove(kind, resourceId).catch(unlessTemporary(false));
      const fetched = await asyncMethodOf(guild, "fetchWebhooks")?.().catch(unlessTemporary(null));
      if (!fetched) return false;
      const webhook = recordsInCollection(fetched).find(hook => hook.id === resourceId);
      if (!webhook) return true;
      const remove = asyncMethodOf(webhook, "delete");
      return remove ? remove(reason()).then(() => true, unlessTemporary(false)) : false;
    },
    recreateWebhook: async webhook => recreateWebhook(await textChannel(webhook.channelId), webhook, reason()).catch(unlessTemporary(null)),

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
      }).catch(unlessTemporary(null));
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
