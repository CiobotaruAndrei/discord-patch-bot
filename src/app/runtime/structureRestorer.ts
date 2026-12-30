import { captureSnapshot, type ProtectedResourceSnapshot } from "../../features/resource-state/resourceState.js";
import { webhookAvatarUrl } from "../../features/anti-raid/raidSnapshotTypes.js";
import { fieldAt, identifierAt } from "../../shared/discordGuildReading.js";
import { asyncMethodOf, callMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { numberOrNull, recordOf } from "../../shared/unknownValues.js";
import { placeForNewRole, returnChannelToPlace, returnRoleToPlace } from "./listPosition.js";
import type { OwnStructureChanges } from "./ownStructureChanges.js";

type ResourceKind = "channel" | "role";
type SavedChannel = Pick<ProtectedResourceSnapshot, "name" | "position" | "parentId" | "topic" | "nsfw" | "rateLimitPerUser" | "channelType" | "overwrites">
  & Partial<Pick<ProtectedResourceSnapshot, "bitrate" | "userLimit">>;
type SavedRole = Pick<ProtectedResourceSnapshot, "name" | "position" | "permissions" | "color" | "hoist" | "mentionable">;

const CATEGORY_CHANNEL_TYPE = 4;
const TOPIC_CHANNEL_TYPES: ReadonlySet<number | null> = new Set([0, 5, 15, 16]);

function present(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== undefined));
}

export function createStructureRestorer(guild: unknown, ownChanges: OwnStructureChanges, reason: () => string) {
  const liveResource = (kind: ResourceKind, id: string): unknown => callMethod(fieldAt(guild, kind === "role" ? "roles" : "channels", "cache"), "get", id);

  function channelPayload(saved: SavedChannel): Record<string, unknown> {
    const payload = present({ nsfw: saved.nsfw, rateLimitPerUser: saved.rateLimitPerUser, bitrate: saved.bitrate, userLimit: saved.userLimit });
    payload.name = saved.name;
    payload.permissionOverwrites = saved.overwrites.map(({ id, type, allow, deny }) => ({ id, type, allow: BigInt(allow), deny: BigInt(deny) }));
    payload.reason = reason();
    if (saved.channelType !== CATEGORY_CHANNEL_TYPE) payload.parent = saved.parentId && liveResource("channel", saved.parentId) ? saved.parentId : null;
    if (saved.topic !== null || TOPIC_CHANNEL_TYPES.has(saved.channelType)) payload.topic = saved.topic;
    return payload;
  }

  function rolePayload(saved: SavedRole): Record<string, unknown> {
    return {
      ...present({
        permissions: saved.permissions === null ? null : BigInt(saved.permissions),
        colors: saved.color === null ? null : { primaryColor: saved.color },
        hoist: saved.hoist,
        mentionable: saved.mentionable
      }),
      name: saved.name,
      reason: reason()
    };
  }

  async function returnToCategory(deletedId: string, deletedAt: number, categoryId: string): Promise<void> {
    const left = new Set(ownChanges.leftWithCategory(deletedId, deletedAt));
    const channels = recordsInCollection(fieldAt(guild, "channels", "cache")).filter(channel =>
      channel.parentId === deletedId || (!channel.parentId && left.has(String(channel.id))));
    if (channels.length === 0) return;
    await asyncMethodOf(fieldAt(guild, "channels"), "setPositions")?.(channels.map(channel => ({
      channel: channel.id, position: numberOrNull(channel.rawPosition) ?? 0, parent: categoryId, lockPermissions: false
    })));
  }

  return {
    async recreateChannel(saved: SavedChannel, deleted?: { id: string; at: number }): Promise<string | null> {
      const create = asyncMethodOf(fieldAt(guild, "channels"), "create");
      if (!create) return null;
      const payload = { ...channelPayload(saved), ...present({ position: saved.position }), type: saved.channelType ?? 0 };
      const channelId = identifierAt(await create(payload), "id");
      if (channelId) ownChanges.remember("channelCreate", channelId);
      if (channelId && deleted && saved.channelType === CATEGORY_CHANNEL_TYPE) await returnToCategory(deleted.id, deleted.at, channelId).catch(() => undefined);
      return channelId;
    },

    async recreateRole(saved: SavedRole): Promise<{ roleId: string | null; positioned: boolean }> {
      const place = saved.position === null ? null : placeForNewRole(guild, saved.position);
      const created = await asyncMethodOf(fieldAt(guild, "roles"), "create")?.(rolePayload(saved));
      const roleId = identifierAt(created, "id");
      if (!roleId) return { roleId: null, positioned: false };
      ownChanges.remember("roleCreate", roleId);
      if (place === null) return { roleId, positioned: true };
      const setPosition = asyncMethodOf(created, "setPosition");
      return { roleId, positioned: setPosition ? await setPosition(place.place, { reason: reason() }).then(() => place.reachable, () => false) : false };
    },

    async restoreChannel(channelId: string, saved: SavedChannel): Promise<boolean> {
      const live = liveResource("channel", channelId);
      const edit = asyncMethodOf(live, "edit");
      if (!edit) return false;
      const converted = saved.channelType !== null && saved.channelType !== recordOf(live).type;
      const edited = await edit({ ...channelPayload(saved), ...(converted ? { type: saved.channelType } : {}) });
      ownChanges.rememberRestored(channelId, captureSnapshot(edited ?? live));
      return returnChannelToPlace(guild, channelId, saved.position, reason());
    },

    async restoreRole(roleId: string, saved: SavedRole): Promise<boolean> {
      const live = liveResource("role", roleId);
      const edit = asyncMethodOf(live, "edit");
      if (!edit) return false;
      const edited = await edit(rolePayload(saved));
      ownChanges.rememberRestored(roleId, captureSnapshot(edited ?? live));
      return returnRoleToPlace(guild, live, saved.position, reason());
    },

    async returnRole(roleId: string, position: number): Promise<boolean> {
      return returnRoleToPlace(guild, liveResource("role", roleId), position, reason());
    },

    async remove(kind: ResourceKind, resourceId: string, why: string = reason()): Promise<boolean> {
      const remove = asyncMethodOf(liveResource(kind, resourceId), "delete");
      if (!remove) return false;
      const deletion = kind === "role" ? "roleDelete" : "channelDelete";
      ownChanges.remember(deletion, resourceId);
      try {
        await remove(why);
      } catch (error: unknown) {
        ownChanges.forget(deletion, resourceId);
        throw error;
      }
      return true;
    }
  };
}

export async function recreateWebhook(channel: unknown, saved: { webhookId: string; name: string; avatar: string | null }, reason: string): Promise<string | null> {
  const create = asyncMethodOf(channel, "createWebhook");
  if (!create) return null;
  const name = saved.name || "webhook";
  const avatar = webhookAvatarUrl(saved.webhookId, saved.avatar);
  const created = await create({ name, ...(avatar ? { avatar } : {}), reason }).catch((error: unknown) => {
    if (!avatar) throw error;
    return create({ name, reason });
  });
  return identifierAt(created, "id");
}
