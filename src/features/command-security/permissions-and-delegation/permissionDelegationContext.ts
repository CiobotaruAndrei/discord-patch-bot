"use strict";

import { fieldAt, identifier } from "../../../shared/discordGuildReading.js";
import { readAuditEntries, type AuditEntry } from "../../../shared/auditLogReading.js";
import { recordsIn } from "../../../shared/unknownValues.js";
import type { PermissionDelegationMetricRecorder } from "../../../shared/metricRecorderPorts.js";
import { AuditLogEvent } from "discord.js";
import { elevatedOn } from "./elevatedPermissions.js";
import type { SanctionActorLike } from "./elevatedRoleSanction.js";
import { type GuildAuditLogModelLike } from "../../admin-records/auditLogRepository.js";
import {
  type BotObservationModelLike,
  type RecordedObservationEvent
} from "../bot-and-account-security/botObservationRepository.js";
import { tr, type TextPerLanguage } from "../../../shared/language/botLanguage.js";

type PermissionSet = { has(flag: bigint): boolean; bitfield?: bigint };
export type AuditEntryId = string | number;
export type RoleLike = {
  id: string;
  name?: string;
  managed?: boolean;
  permissions: PermissionSet;
  guild: GuildLike;
  setPermissions?(permissions: bigint, reason?: string): Promise<unknown>;
};
export type OverwriteLike = { id: string; allow: PermissionSet; deny: PermissionSet };
type OverwriteCollection = { values(): IterableIterator<OverwriteLike> };
export type ChannelLike = {
  id: string;
  name?: string;
  guild?: GuildLike | null;
  permissionOverwrites?: {
    cache?: OverwriteCollection;
    edit?(targetId: string, permissions: Record<string, boolean | null>, options?: { reason?: string }): Promise<unknown>;
  };
};
type RoleCollection = { values(): IterableIterator<RoleLike> };
export type MemberLike = {
  id: string;
  guild: GuildLike;
  roles?: {
    cache?: RoleCollection;
    remove?(roleId: string, reason?: string): Promise<unknown>;
  };
};
export interface AuditMatch {
  executorId: string | null;
  entryId: AuditEntryId | null;
}
export type GuildLike = {
  id: string;
  ownerId?: string;
  fetchAuditLogs?(options: { type: AuditLogEvent; limit: number }): Promise<unknown>;
};
export interface GuardedDelegationGate {
  readSituation(guildId: string): Promise<{ guardEnabled: boolean; raidConfirmed: boolean; unavailable?: boolean }>;
  consumeApproval(guildId: string, requesterId: string, permissions: readonly string[], targetId: string): Promise<{ _id: string } | null>;
}

export interface DelegationSanctionContext {
  botHighestRolePosition: number | null;
  everyoneRoleId: string;
  resolveActor(actorId: string): Promise<SanctionActorLike | null>;
}

export interface PermissionDelegationRuntimeDeps {
  sanctionContext(guildId: string): Promise<DelegationSanctionContext | null>;
  GuildModel?: BotObservationModelLike;
  GuildAuditLogModel: GuildAuditLogModelLike;
  adminAlert(kind: string, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string): Promise<unknown>;
  metrics?: PermissionDelegationMetricRecorder;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  guard?: GuardedDelegationGate;
  reportRaidActor?: (guildId: string, actorId: string, surface: string) => Promise<unknown>;
}

const AUDIT_LOG_MATCH_WINDOW_MS = 60_000;
export const AUDIT_LOG_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000];

export interface ProtectedPermission {
  flag: bigint;
  label: string;
}

export interface ChannelProtectedPermission extends ProtectedPermission {
  option: string;
}

export const PROTECTED_PERMISSIONS: readonly ProtectedPermission[] = elevatedOn("role")
  .map(({ flag, label }) => ({ flag, label }));

export const CHANNEL_PROTECTED_PERMISSIONS: readonly ChannelProtectedPermission[] = elevatedOn("overwrite")
  .map(({ flag, label, name }) => ({ flag, label, option: name }));

export function isTrustedActor(guild: GuildLike, actorId: string | null): boolean {
  if (!actorId) return false;
  return actorId === guild.ownerId || actorId === identifier(fieldAt(guild, "members", "me", "id"));
}

export function explicitlyHas(bits: bigint, flag: bigint): boolean {
  return (bits & flag) === flag;
}

export function explicitProtectedPermissions(bits: bigint): ProtectedPermission[] {
  return PROTECTED_PERMISSIONS.filter(({ flag }) => explicitlyHas(bits, flag));
}

export function grantedProtectedPermissions(previousBits: bigint, nextBits: bigint): ProtectedPermission[] {
  return PROTECTED_PERMISSIONS.filter(({ flag }) => explicitlyHas(nextBits, flag) && !explicitlyHas(previousBits, flag));
}

export function protectedMask(granted: readonly ProtectedPermission[]): bigint {
  return granted.reduce((mask, { flag }) => mask | flag, 0n);
}

export function requireBitfield(permissions: PermissionSet, subject: string): bigint {
  if (typeof permissions.bitfield !== "bigint") {
    throw new Error(`Bitfield-ul permisiunilor pentru ${subject} nu este disponibil pentru restaurarea stricta.`);
  }
  return permissions.bitfield;
}

export async function closestAuditMatch(
  guild: GuildLike,
  types: readonly AuditLogEvent[],
  eventTime: number,
  processed: ReadonlySet<AuditEntryId>,
  concerns: (entry: AuditEntry) => boolean
): Promise<AuditMatch> {
  const entries = await recentAuditEntries(guild, types, eventTime, processed, concerns);
  const distance = (entry: AuditEntry): number => Math.abs(eventTime - entry.createdTimestamp);
  const [closest] = entries.sort((left, right) => distance(left) - distance(right));
  return closest ? { executorId: closest.executorId, entryId: closest.id } : { executorId: null, entryId: null };
}

function recentAuditEntries(
  guild: GuildLike,
  types: readonly AuditLogEvent[],
  eventTime: number,
  processed: ReadonlySet<AuditEntryId>,
  concerns: (entry: AuditEntry) => boolean
): Promise<AuditEntry[]> {
  return readAuditEntries(guild, types, eventTime, entry =>
    concerns(entry)
    && Math.abs(eventTime - entry.createdTimestamp) <= AUDIT_LOG_MATCH_WINDOW_MS
    && !(entry.id !== null && processed.has(entry.id)));
}

export function auditMatch(guild: GuildLike, type: AuditLogEvent, targetId: string, eventTime: number, processed: ReadonlySet<AuditEntryId>): Promise<AuditMatch> {
  return closestAuditMatch(guild, [type], eventTime, processed, entry => entry.targetId === targetId);
}

export async function recentlyAddedRoleIds(guild: GuildLike, memberId: string, eventTime: number, processed: ReadonlySet<AuditEntryId>): Promise<Set<string>> {
  const entries = await recentAuditEntries(guild, [AuditLogEvent.MemberRoleUpdate], eventTime, processed, entry => entry.targetId === memberId);
  return new Set(entries
    .flatMap(entry => entry.changes ?? [])
    .filter(change => change.key === "$add")
    .flatMap(change => recordsIn(change.new))
    .flatMap(role => identifier(role.id) ?? []));
}

export async function matchWithRetry(
  lookup: () => Promise<AuditMatch>,
  wait: (ms: number) => Promise<void>
): Promise<AuditMatch> {
  let match = await lookup();
  for (const delayMs of AUDIT_LOG_RETRY_DELAYS_MS) {
    if (match.executorId) return match;
    await wait(delayMs);
    match = await lookup();
  }
  return match;
}

export async function revertEach<T>(
  items: readonly T[],
  label: (item: T) => string,
  revert: (item: T) => Promise<unknown>
): Promise<string[]> {
  const failed: string[] = [];
  for (const item of items) {
    try {
      await revert(item);
    } catch {
      failed.push(label(item));
    }
  }
  return failed;
}

export function failedRevertNote(failed: readonly string[]): string {
  return failed.length === 0
    ? ""
    : tr` NU au putut fi anulate: ${failed.join(", ")} (rol peste rolul botului sau permisiuni lipsa); verificare manuala necesara.`;
}

export const INCOMPLETE_REVERT_ACTION = "protected-delegation-revert-incomplete";
export const INCOMPLETE_REVERT_TITLE = () => tr`Delegare neautorizata care NU a putut fi anulata complet`;

export function roles(member: MemberLike): RoleLike[] {
  return member.roles?.cache ? [...member.roles.cache.values()] : [];
}

export function overwrites(channel: ChannelLike): OverwriteLike[] {
  return channel.permissionOverwrites?.cache ? [...channel.permissionOverwrites.cache.values()] : [];
}

export function channelOverwriteMatch(guild: GuildLike, channelId: string, eventTime: number, processed: ReadonlySet<AuditEntryId>): Promise<AuditMatch> {
  return closestAuditMatch(
    guild,
    [AuditLogEvent.ChannelOverwriteUpdate, AuditLogEvent.ChannelOverwriteCreate],
    eventTime,
    processed,
    entry => entry.targetId === channelId
  );
}

export type { RecordedObservationEvent };
