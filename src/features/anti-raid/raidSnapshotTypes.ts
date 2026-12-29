"use strict";

import type { ExactKeys, Proven } from "../../shared/dependencyKeyContract.js";
import { tr } from "../../shared/language/botLanguage.js";
export const RAID_SNAPSHOT_VERSION = 1;

export interface RoleRemap {
  previousRoleId: string;
  nextRoleId: string;
}

export function remapOverwrites(
  overwrites: readonly SnapshotOverwrite[],
  remaps: readonly RoleRemap[]
): SnapshotOverwrite[] {
  if (remaps.length === 0) return [...overwrites];
  const byPrevious = new Map(remaps.map(entry => [entry.previousRoleId, entry.nextRoleId]));
  return overwrites.map(overwrite => {
    const next = byPrevious.get(overwrite.id);
    return next ? { ...overwrite, id: next } : overwrite;
  });
}

export interface SnapshotOverwrite {
  id: string;
  type: number;
  allow: string;
  deny: string;
}

export interface SnapshotChannel {
  channelId: string;
  name: string;
  channelType: number;
  parentId: string | null;
  position: number | null;
  topic: string | null;
  nsfw: boolean | null;
  rateLimitPerUser: number | null;
  bitrate?: number | null;
  userLimit?: number | null;
  overwrites: SnapshotOverwrite[];
}

export interface SnapshotRole {
  roleId: string;
  name: string;
  permissions: string;
  position: number;
  color: number | null;
  hoist: boolean;
  mentionable: boolean;
  managed: boolean;
}

export interface SnapshotWebhook {
  webhookId: string;
  channelId: string;
  name: string;
  avatar: string | null;
}

export interface SnapshotInvite {
  code: string;
  channelId: string | null;
  inviterId: string | null;
  maxAge: number | null;
  maxUses: number | null;
  temporary: boolean;
}

export interface SnapshotProtections {
  moderationGuardEnabled: boolean;
  antiRaidEnabled: boolean;
  antiRaidDryRunEnabled: boolean;
  threatProtectionEnabled: boolean;
  adProtectionEnabled: boolean;
  newAccountAlertsEnabled: boolean;
}

export const SNAPSHOT_PROTECTION_KEYS = [
  "moderationGuardEnabled", "antiRaidEnabled", "antiRaidDryRunEnabled",
  "threatProtectionEnabled", "adProtectionEnabled", "newAccountAlertsEnabled"
] as const;

export type SnapshotProtectionKeysComplete = Proven<ExactKeys<SnapshotProtections, typeof SNAPSHOT_PROTECTION_KEYS>>;

export interface RaidSnapshot {
  version: number;
  capturedAt: Date;
  channels: SnapshotChannel[];
  roles: SnapshotRole[];
  webhooks: SnapshotWebhook[];
  invites: SnapshotInvite[];
  protections: SnapshotProtections;
}

export const RECOVERY_OPERATION_KINDS = [
  "recreate-channel",
  "recreate-role",
  "recreate-webhook",
  "restore-invite",
  "restore-channel",
  "restore-role",
  "remove-extra-channel",
  "remove-extra-role",
  "remove-extra-webhook",
  "restore-position",
  "restore-order",
  "restore-protection"
] as const;

export type RecoveryOperationKind = typeof RECOVERY_OPERATION_KINDS[number];

export const RECOVERY_STATUSES = ["pending", "done", "skipped", "owner-intervention-required"] as const;

export type RecoveryStatus = typeof RECOVERY_STATUSES[number];

export interface RecoveryOperation {
  kind: RecoveryOperationKind;
  resourceId: string;
  label: string;
  status: RecoveryStatus;
  attempts: number;
  detail: string | null;
  startedAt?: Date | null;
}

export interface CurrentServerState {
  channelIds: readonly string[];
  roleIds: readonly string[];
  webhookIds: readonly string[] | null;
  webhooks?: readonly { webhookId: string; channelId: string; name: string; creatorId: string | null }[];
  inviteCodes: readonly string[] | null;
  protections: SnapshotProtections | null;
  lockedChannelIds?: readonly string[] | null;
  channels?: readonly SnapshotChannel[];
  roles?: readonly SnapshotRole[];
}

const CHANNEL_DIFF_FIELDS = ["name", "channelType", "parentId", "position", "topic", "nsfw", "rateLimitPerUser"] as const;
const VOICE_DIFF_FIELDS = ["bitrate", "userLimit"] as const;
const ROLE_DIFF_FIELDS = ["name", "permissions", "position", "color", "hoist", "mentionable"] as const;

const SEND_MESSAGES_BIT = 1n << 11n;

function withSendMessagesDenied(overwrites: readonly SnapshotOverwrite[], roleId: string): SnapshotOverwrite[] {
  const current = overwrites.find(entry => entry.id === roleId) ?? { id: roleId, type: 0, allow: "0", deny: "0" };
  return [
    ...overwrites.filter(entry => entry.id !== roleId),
    {
      ...current,
      allow: String(BigInt(current.allow) & ~SEND_MESSAGES_BIT),
      deny: String(BigInt(current.deny) | SEND_MESSAGES_BIT)
    }
  ];
}

export function withManualLocks(snapshot: RaidSnapshot, lockedChannelIds: readonly string[], everyoneId: string): RaidSnapshot {
  if (lockedChannelIds.length === 0) return snapshot;
  const locked = new Set(lockedChannelIds);
  return {
    ...snapshot,
    channels: snapshot.channels.map(channel => locked.has(channel.channelId)
      ? { ...channel, overwrites: withSendMessagesDenied(channel.overwrites, everyoneId) }
      : channel)
  };
}

function changesPermissions(overwrite: SnapshotOverwrite): boolean {
  return overwrite.allow !== "0" || overwrite.deny !== "0";
}

function sameOverwrites(expected: readonly SnapshotOverwrite[], live: readonly SnapshotOverwrite[]): boolean {
  const left = expected.filter(changesPermissions);
  const right = live.filter(changesPermissions);
  if (left.length !== right.length) return false;
  const byId = new Map(right.map(entry => [entry.id, entry]));
  return left.every(entry => {
    const other = byId.get(entry.id);
    return other !== undefined && other.allow === entry.allow && other.deny === entry.deny && other.type === entry.type;
  });
}

function diffChannel(expected: SnapshotChannel, live: SnapshotChannel): string[] {
  const changed: string[] = CHANNEL_DIFF_FIELDS.filter(field => expected[field] !== live[field]);
  changed.push(...VOICE_DIFF_FIELDS.filter(field => typeof expected[field] === "number" && expected[field] !== live[field]));
  if (!sameOverwrites(expected.overwrites, live.overwrites)) changed.push("permissions");
  return changed;
}

function diffRole(expected: SnapshotRole, live: SnapshotRole): string[] {
  return ROLE_DIFF_FIELDS.filter(field => expected[field] !== live[field]);
}

export function emptyProtections(): SnapshotProtections {
  return {
    moderationGuardEnabled: false,
    antiRaidEnabled: false,
    antiRaidDryRunEnabled: false,
    threatProtectionEnabled: false,
    adProtectionEnabled: false,
    newAccountAlertsEnabled: false
  };
}
const CATEGORY_CHANNEL_TYPE = 4;

function isCategory(channel: SnapshotChannel): boolean {
  return channel.channelType === CATEGORY_CHANNEL_TYPE;
}

function byCategoryFirst(left: SnapshotChannel, right: SnapshotChannel): number {
  if (isCategory(left) === isCategory(right)) return (left.position ?? 0) - (right.position ?? 0);
  return isCategory(left) ? -1 : 1;
}

export interface RecoveryScope {
  createdChannelIds?: readonly string[];
  createdRoleIds?: readonly string[];
  createdWebhookIds?: readonly string[];
  participantIds?: readonly string[];
}

function operation(kind: RecoveryOperationKind, resourceId: string, label: string): RecoveryOperation {
  return { kind, resourceId, label, status: "pending", attempts: 0, detail: null };
}

export function planRecovery(
  snapshot: RaidSnapshot,
  current: CurrentServerState,
  scope: RecoveryScope = {}
): RecoveryOperation[] {
  const operations: RecoveryOperation[] = [];
  let rolesMoved = false;
  let channelsMoved = false;
  const liveChannelsById = new Map((current.channels ?? []).map(channel => [channel.channelId, channel]));
  const liveRolesById = new Map((current.roles ?? []).map(role => [role.roleId, role]));
  const liveChannels = new Set(current.channelIds);
  const liveRoles = new Set(current.roleIds);
  const liveWebhooks = current.webhookIds ? new Set(current.webhookIds) : null;
  const liveInvites = current.inviteCodes ? new Set(current.inviteCodes) : null;

  const knownChannels = new Set(snapshot.channels.map(channel => channel.channelId));
  for (const channelId of scope.createdChannelIds ?? []) {
    if (knownChannels.has(channelId) || !liveChannels.has(channelId)) continue;
    const live = liveChannelsById.get(channelId);
    operations.push(operation("remove-extra-channel", channelId, live?.name ?? channelId));
  }

  const knownRoles = new Set(snapshot.roles.map(role => role.roleId));
  for (const roleId of scope.createdRoleIds ?? []) {
    if (knownRoles.has(roleId) || !liveRoles.has(roleId)) continue;
    const live = liveRolesById.get(roleId);
    if (live?.managed) continue;
    operations.push(operation("remove-extra-role", roleId, live?.name ?? roleId));
  }

  const knownWebhooks = new Set(snapshot.webhooks.map(webhook => webhook.webhookId));
  const raidWebhookIds = new Set(scope.createdWebhookIds ?? []);
  for (const webhook of current.webhooks ?? []) {
    if (knownWebhooks.has(webhook.webhookId)) continue;
    const byParticipant = webhook.creatorId !== null && scope.participantIds?.includes(webhook.creatorId) === true;
    if (byParticipant || raidWebhookIds.has(webhook.webhookId)) operations.push(operation("remove-extra-webhook", webhook.webhookId, webhook.name));
  }

  const rolesBottomUp = [...snapshot.roles].sort((left, right) => left.position - right.position);
  for (const role of rolesBottomUp) {
    if (liveRoles.has(role.roleId) || role.managed) continue;
    operations.push({ kind: "recreate-role", resourceId: role.roleId, label: role.name, status: "pending", attempts: 0, detail: null });
  }

  const missingChannels = snapshot.channels.filter(channel => !liveChannels.has(channel.channelId));
  for (const channel of [...missingChannels].sort(byCategoryFirst)) {
    operations.push({ kind: "recreate-channel", resourceId: channel.channelId, label: channel.name, status: "pending", attempts: 0, detail: null });
  }

  for (const webhook of snapshot.webhooks) {
    if (liveWebhooks?.has(webhook.webhookId)) continue;
    operations.push({ kind: "recreate-webhook", resourceId: webhook.webhookId, label: webhook.name, status: "pending", attempts: 0, detail: null });
  }

  for (const role of rolesBottomUp) {
    const live = liveRolesById.get(role.roleId);
    if (!live || role.managed) continue;
    const changed = diffRole(role, live);
    rolesMoved ||= changed.includes("position");
    if (changed.length > 0) operations.push(operation("restore-role", role.roleId, `${role.name} (${changed.join(", ")})`));
  }

  for (const channel of snapshot.channels) {
    const live = liveChannelsById.get(channel.channelId);
    if (!live) continue;
    const changed = diffChannel(channel, live);
    channelsMoved ||= changed.includes("position") || changed.includes("parentId");
    const refersToMissingRole = channel.overwrites.some(entry => knownRoles.has(entry.id) && !liveRoles.has(entry.id) && changesPermissions(entry));
    if (refersToMissingRole && !changed.includes("permissions")) changed.push("permissions");
    if (changed.length > 0) operations.push(operation("restore-channel", channel.channelId, `${channel.name} (${changed.join(", ")})`));
  }

  const planned = new Set(operations.map(({ kind }) => kind));
  if (rolesMoved || planned.has("recreate-role")) operations.push(operation("restore-order", "role", tr`ordinea rolurilor`));
  if (channelsMoved || planned.has("recreate-channel")) operations.push(operation("restore-order", "channel", tr`ordinea canalelor`));

  for (const invite of snapshot.invites) {
    if (liveInvites?.has(invite.code)) continue;
    operations.push({ kind: "restore-invite", resourceId: invite.code, label: invite.code, status: "pending", attempts: 0, detail: null });
  }

  for (const key of SNAPSHOT_PROTECTION_KEYS) {
    if (current.protections?.[key] || !snapshot.protections[key]) continue;
    operations.push({ kind: "restore-protection", resourceId: key, label: key, status: "pending", attempts: 0, detail: null });
  }

  return operations;
}

export const UNREADABLE_STATE_DETAIL = "starea curenta nu a putut fi citita";

export function unreadableRecoveryKinds(current: CurrentServerState): ReadonlySet<RecoveryOperationKind> {
  const kinds = new Set<RecoveryOperationKind>();
  if (!current.webhookIds) kinds.add("recreate-webhook").add("remove-extra-webhook");
  if (!current.inviteCodes) kinds.add("restore-invite");
  if (!current.protections) kinds.add("restore-protection");
  if (current.lockedChannelIds === null) kinds.add("restore-channel");
  return kinds;
}

export function recoveryComplete(operations: readonly RecoveryOperation[]): boolean {
  return operations.every(operation => operation.status === "done" || operation.status === "skipped");
}

export function describeRecovery(operations: readonly RecoveryOperation[]): string {
  if (operations.length === 0) return tr`Nu a ramas nimic de recreat: structura serverului este cea din snapshot.`;
  const done = operations.filter(operation => operation.status === "done").length;
  const blocked = operations.filter(operation => operation.status === "owner-intervention-required");
  const skipped = operations.filter(operation => operation.status === "skipped").length;

  const parts = [tr`${done} din ${operations.length} operatiuni de restaurare au reusit.`];
  if (skipped > 0) parts.push(tr`${skipped} nu mai erau necesare.`);
  const unread = operations.filter(operation => operation.status === "pending" && operation.detail === UNREADABLE_STATE_DETAIL).length;
  if (unread > 0) parts.push(tr`${unread} nu au putut fi verificate inca si se reincearca.`);
  if (blocked.length > 0) {
    parts.push(
      tr`Cer interventia ownerului: ${blocked.map(operation => `${operation.label} (${operation.detail ?? tr`motiv necunoscut`})`).join(", ")}.`
    );
  }
  parts.push(tr`Resursele recreate au ID-uri noi, deci permisiunile per-membru, mesajele si linkurile vechi nu pot fi recuperate.`);

  const webhooks = operations.filter(operation => operation.kind === "recreate-webhook" && operation.status === "done");
  if (webhooks.length > 0) {
    parts.push(
      tr`${webhooks.length} webhook-uri au fost recreate: ${webhooks.map(operation => operation.label).join(", ")}. `
        + tr`URL-urile lor sunt noi si se iau din Server Settings > Integrations - sunt credentiale, deci nu se publica aici.`
    );
  }

  const invites = operations.filter(operation => operation.kind === "restore-invite" && operation.status === "done");
  if (invites.length > 0) {
    parts.push(tr`${invites.length} invitatii au fost recreate cu coduri noi; cele vechi nu mai functioneaza.`);
  }

  return parts.join(" ");
}

export interface RoleRecreation {
  roleId: string | null;
  positioned: boolean;
}

export interface ResourceRemap {
  previousId: string;
  nextId: string;
}

export function liveReplacements(remaps: readonly ResourceRemap[], existing: ReadonlySet<string>): ResourceRemap[] {
  const next = new Map(remaps.map(entry => [entry.previousId, entry.nextId]));
  return [...next.keys()].flatMap(previousId => {
    const visited = new Set([previousId]);
    let current = next.get(previousId);
    while (current && !existing.has(current) && !visited.has(current)) {
      visited.add(current);
      current = next.get(current);
    }
    return current && existing.has(current) ? [{ previousId, nextId: current }] : [];
  });
}

export function withAbandonedReplacements(recreated: readonly ResourceRemap[], known: readonly ResourceRemap[], existing: ReadonlySet<string>): ResourceRemap[] {
  return recreated.flatMap(({ previousId, nextId }) => {
    const earlier = new Set([previousId]);
    for (const id of earlier) {
      for (const entry of known) {
        if (entry.previousId === id && entry.nextId !== nextId && !existing.has(entry.nextId)) earlier.add(entry.nextId);
      }
    }
    return [...earlier].map(id => ({ previousId: id, nextId }));
  });
}

export function remapChannelId(channelId: string | null, recreated: readonly ResourceRemap[]): string | null {
  if (!channelId) return null;
  const moved = recreated.find(entry => entry.previousId === channelId);
  return moved ? moved.nextId : channelId;
}

export function webhookAvatarUrl(webhookId: string, avatar: string | null): string | null {
  if (!avatar) return null;
  if (avatar.startsWith("http") || avatar.startsWith("data:")) return avatar;
  const extension = avatar.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/avatars/${webhookId}/${avatar}.${extension}`;
}
