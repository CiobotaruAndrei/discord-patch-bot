"use strict";

import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import type { RememberUnfinishedSanction } from "../moderation-guard/unfinishedSanctions.js";
import { fieldAt, identifier } from "../../shared/discordGuildReading.js";
import { readAuditEntries, type AuditEntry } from "../../shared/auditLogReading.js";
import { findChangeAuthor, madeWithinWindow } from "../../shared/changeAuthor.js";
import { recordsIn } from "../../shared/unknownValues.js";
import type { PermissionDelegationMetricRecorder } from "../../shared/metricRecorderPorts.js";
import { AuditLogEvent } from "discord.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { GuardSituationReader, ReportRaidActor } from "../moderation-guard/guardedChangeReview.js";
import { elevatedOn } from "../moderation-guard/elevatedPermissions.js";
import type { SanctionServer } from "../moderation-guard/elevatedRoleSanction.js";
import { type GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import {
  type BotObservationModelLike,
  type RecordedObservationEvent
} from "../account-security/botObservationRepository.js";
import type { RememberPermittedChange } from "../anti-raid/permittedChanges.js";
import { tr, type TextPerLanguage } from "../../shared/language/botLanguage.js";

type PermissionSet = { has: (flag: bigint) => boolean; bitfield?: bigint };
export type AuditEntryId = string | number;
export type RoleLike = {
  id: string;
  name?: string;
  managed?: boolean;
  permissions: PermissionSet;
  guild: GuildLike;
  setPermissions?: (permissions: bigint, reason?: string) => Promise<unknown>;
};
export type OverwriteLike = { id: string; allow: PermissionSet; deny: PermissionSet };
type OverwriteCollection = { values: () => IterableIterator<OverwriteLike> };
export type ChannelLike = {
  id: string;
  name?: string;
  guild?: GuildLike | null;
  permissionOverwrites?: {
    cache?: OverwriteCollection;
    edit?: (targetId: string, permissions: Record<string, boolean | null>, options?: { reason?: string }) => Promise<unknown>;
  };
};
type RoleCollection = { values: () => IterableIterator<RoleLike> };
export type MemberLike = {
  id: string;
  guild: GuildLike;
  roles?: {
    cache?: RoleCollection;
    remove?: (roleId: string, reason?: string) => Promise<unknown>;
  };
};
export interface AuditMatch {
  executorId: string | null;
  entryId: AuditEntryId | null;
}
export type GuildLike = {
  id: string;
  ownerId?: string;
  fetchAuditLogs?: (options: { type: AuditLogEvent; limit: number }) => Promise<unknown>;
};
export interface GuardedDelegationGate extends GuardSituationReader {
  consumeApproval: (guildId: string, requesterId: string, permissions: readonly string[], targetId: string) => Promise<{ _id: string } | null>;
}

export interface PermissionDelegationRuntimeDeps {
  sanctionContext: (guildId: string) => Promise<SanctionServer | null>;
  GuildModel: BotObservationModelLike;
  GuildAuditLogModel: GuildAuditLogModelLike;
  adminAlert: (kind: AdminAlertKind, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string) => Promise<unknown>;
  metrics: PermissionDelegationMetricRecorder;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  guard: GuardedDelegationGate;
  reportRaidActor: ReportRaidActor;
  rememberPermitted: RememberPermittedChange;
  logger: LoggerFunction;
  retrySanctionLater: RememberUnfinishedSanction;
}

interface AuditMatchSearch {
  guild: GuildLike;
  types: readonly AuditLogEvent[];
  eventTime: number;
  processed: ReadonlySet<AuditEntryId>;
  concerns: (entry: AuditEntry) => boolean;
  isExactChange?: (entry: AuditEntry) => boolean;
  wait: (ms: number) => Promise<void>;
}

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

export function trustedAuthorsOf(guild: GuildLike): { ownerId: string | null; selfBotId: string | null } {
  return { ownerId: guild.ownerId ?? null, selfBotId: identifier(fieldAt(guild, "members", "me", "id")) };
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

function recentAuditEntries(
  guild: GuildLike,
  types: readonly AuditLogEvent[],
  eventTime: number,
  processed: ReadonlySet<AuditEntryId>,
  concerns: (entry: AuditEntry) => boolean
): Promise<AuditEntry[]> {
  return readAuditEntries(guild, types, eventTime, entry =>
    concerns(entry) && madeWithinWindow(entry, eventTime) && !isProcessed(entry, processed));
}

function isProcessed(entry: AuditEntry, processed: ReadonlySet<AuditEntryId>): boolean {
  return entry.id !== null && processed.has(entry.id);
}

export async function findAuditMatch(search: AuditMatchSearch): Promise<AuditMatch> {
  const { guild, types, eventTime, processed, concerns, isExactChange, wait } = search;
  const author = await findChangeAuthor({
    guild, types, eventTime, wait, isExactChange, concerns: entry => concerns(entry) && !isProcessed(entry, processed)
  });
  return { executorId: author?.executorId ?? null, entryId: author?.id ?? null };
}

function addedRoleIds(entries: readonly AuditEntry[]): Set<string> {
  return new Set(entries
    .flatMap(entry => entry.changes ?? [])
    .filter(change => change.key === "$add")
    .flatMap(change => recordsIn(change.new))
    .flatMap(role => identifier(role.id) ?? []));
}

export function mayHaveAdded(entry: AuditEntry, roleIds: readonly string[]): boolean {
  if (!entry.changes) return true;
  const added = addedRoleIds([entry]);
  return roleIds.some(roleId => added.has(roleId));
}

export async function recentlyAddedRoleIds(guild: GuildLike, memberId: string, eventTime: number, processed: ReadonlySet<AuditEntryId>): Promise<Set<string>> {
  return addedRoleIds(await recentAuditEntries(guild, [AuditLogEvent.MemberRoleUpdate], eventTime, processed, entry => entry.targetId === memberId));
}

export async function revertEach<T>(
  items: readonly T[],
  label: (item: T) => string,
  revert: (item: T) => Promise<unknown>,
  onFailure: (error: unknown) => void
): Promise<string[]> {
  const failed: string[] = [];
  for (const item of items) {
    try {
      await revert(item);
    } catch (error: unknown) {
      onFailure(error);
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

export type { RecordedObservationEvent };
