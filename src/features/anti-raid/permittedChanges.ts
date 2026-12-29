import { withPermissionChange } from "../resource-state/permissionChange.js";
import type { ProtectedResourceSnapshot, ResourceChangeAction } from "../resource-state/resourceState.js";
import type { RaidSnapshot, ResourceRemap, SnapshotChannel, SnapshotRole } from "./raidSnapshotTypes.js";

export const PERMITTED_CHANGE_KINDS = ["channel", "role", "webhook"] as const;

export interface PermittedChange {
  at: Date;
  kind: typeof PERMITTED_CHANGE_KINDS[number];
  resourceId: string;
  before: ProtectedResourceSnapshot | null;
  after: ProtectedResourceSnapshot | null;
}

export type RememberPermittedChange = (guildId: string, change: PermittedChange) => Promise<unknown>;

export function snapshotChannel(channelId: string, state: ProtectedResourceSnapshot): SnapshotChannel {
  const { name, channelType, parentId, position, topic, nsfw, rateLimitPerUser, bitrate, userLimit, overwrites } = state;
  return { channelId, name: name || channelId, channelType: channelType ?? 0, parentId, position, topic, nsfw, rateLimitPerUser, bitrate, userLimit, overwrites };
}

export function snapshotRole(roleId: string, state: ProtectedResourceSnapshot, managed: boolean): SnapshotRole {
  const { name, permissions, position, color, hoist, mentionable } = state;
  return { roleId, name: name || roleId, permissions: permissions ?? "0", position: position ?? 0, color, hoist: hoist === true, mentionable: mentionable === true, managed };
}

export function changeLimitedTo(
  actions: readonly ResourceChangeAction[],
  before: ProtectedResourceSnapshot,
  after: ProtectedResourceSnapshot
): ProtectedResourceSnapshot {
  return {
    ...before,
    ...(actions.includes("rename") ? { name: after.name } : {}),
    ...(actions.includes("move") ? { parentId: after.parentId } : {}),
    ...(actions.includes("permissions") ? { permissions: after.permissions, overwrites: after.overwrites } : {})
  };
}

function changedChannel(channel: SnapshotChannel, before: SnapshotChannel, after: SnapshotChannel): SnapshotChannel {
  const { overwrites } = withPermissionChange({ permissions: null, overwrites: channel.overwrites },
    { permissions: null, overwrites: before.overwrites }, { permissions: null, overwrites: after.overwrites });
  return {
    ...channel,
    overwrites,
    ...(before.name === after.name ? {} : { name: after.name }),
    ...(before.channelType === after.channelType ? {} : { channelType: after.channelType }),
    ...(before.parentId === after.parentId ? {} : { parentId: after.parentId }),
    ...(before.topic === after.topic ? {} : { topic: after.topic }),
    ...(before.nsfw === after.nsfw ? {} : { nsfw: after.nsfw }),
    ...(before.rateLimitPerUser === after.rateLimitPerUser ? {} : { rateLimitPerUser: after.rateLimitPerUser }),
    ...(before.bitrate === after.bitrate ? {} : { bitrate: after.bitrate }),
    ...(before.userLimit === after.userLimit ? {} : { userLimit: after.userLimit })
  };
}

function changedRole(role: SnapshotRole, before: SnapshotRole, after: SnapshotRole): SnapshotRole {
  const { permissions } = withPermissionChange({ permissions: role.permissions, overwrites: [] },
    { permissions: before.permissions, overwrites: [] }, { permissions: after.permissions, overwrites: [] });
  return {
    ...role,
    permissions,
    ...(before.name === after.name ? {} : { name: after.name }),
    ...(before.color === after.color ? {} : { color: after.color }),
    ...(before.hoist === after.hoist ? {} : { hoist: after.hoist }),
    ...(before.mentionable === after.mentionable ? {} : { mentionable: after.mentionable })
  };
}

function withoutChannel(snapshot: RaidSnapshot, channelId: string): RaidSnapshot {
  return {
    ...snapshot,
    channels: snapshot.channels.filter(channel => channel.channelId !== channelId)
      .map(channel => channel.parentId === channelId ? { ...channel, parentId: null } : channel),
    webhooks: snapshot.webhooks.filter(webhook => webhook.channelId !== channelId),
    invites: snapshot.invites.filter(invite => invite.channelId !== channelId)
  };
}

function withoutRole(snapshot: RaidSnapshot, roleId: string): RaidSnapshot {
  return {
    ...snapshot,
    roles: snapshot.roles.filter(role => role.roleId !== roleId),
    channels: snapshot.channels.map(channel => ({ ...channel, overwrites: channel.overwrites.filter(entry => entry.id !== roleId) }))
  };
}

function originalIds(snapshot: RaidSnapshot, remaps: readonly ResourceRemap[]): (id: string) => string {
  const known = new Set([
    ...snapshot.channels.map(channel => channel.channelId), ...snapshot.roles.map(role => role.roleId), ...snapshot.webhooks.map(webhook => webhook.webhookId)
  ]);
  const previousOf = new Map(remaps.map(entry => [entry.nextId, entry.previousId]));
  return id => {
    const visited = new Set<string>();
    let current: string | undefined = id;
    while (current && !known.has(current) && !visited.has(current)) {
      visited.add(current);
      current = previousOf.get(current);
    }
    return current && known.has(current) ? current : id;
  };
}

function applyChange(snapshot: RaidSnapshot, change: PermittedChange, originalOf: (id: string) => string): RaidSnapshot {
  const id = originalOf(change.resourceId);
  if (change.kind === "webhook") return { ...snapshot, webhooks: snapshot.webhooks.filter(webhook => webhook.webhookId !== id) };
  if (!change.after) return change.kind === "channel" ? withoutChannel(snapshot, id) : withoutRole(snapshot, id);

  if (change.kind === "role") {
    const after = snapshotRole(id, change.after, false);
    if (!change.before) return snapshot.roles.some(role => role.roleId === id) ? snapshot : { ...snapshot, roles: [...snapshot.roles, after] };
    const before = snapshotRole(id, change.before, false);
    return { ...snapshot, roles: snapshot.roles.map(role => role.roleId === id ? changedRole(role, before, after) : role) };
  }

  const channelOf = (state: ProtectedResourceSnapshot): SnapshotChannel => ({
    ...snapshotChannel(id, state),
    parentId: state.parentId === null ? null : originalOf(state.parentId),
    overwrites: state.overwrites.map(entry => ({ ...entry, id: originalOf(entry.id) }))
  });
  const after = channelOf(change.after);
  if (!change.before) return snapshot.channels.some(channel => channel.channelId === id) ? snapshot : { ...snapshot, channels: [...snapshot.channels, after] };
  const before = channelOf(change.before);
  return { ...snapshot, channels: snapshot.channels.map(channel => channel.channelId === id ? changedChannel(channel, before, after) : channel) };
}

export function withPermittedChanges(snapshot: RaidSnapshot, changes: readonly PermittedChange[], remaps: readonly ResourceRemap[]): RaidSnapshot {
  return changes
    .filter(change => change.at.getTime() >= snapshot.capturedAt.getTime())
    .sort((left, right) => left.at.getTime() - right.at.getTime())
    .reduce((state, change) => applyChange(state, change, originalIds(state, remaps)), snapshot);
}
