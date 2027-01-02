"use strict";

import { idIfKnown } from "../../shared/knownIds.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { waitFor } from "../../shared/wait.js";
import { AuditLogEvent } from "discord.js";
import { errorMessage } from "../../shared/errors.js";
import { findChangeAuthor } from "../../shared/changeAuthor.js";
import { mayHaveSet, type AuditEntry } from "../../shared/auditLogReading.js";
import { textOf } from "../../shared/unknownValues.js";
import { recordServerAuditEntry, type GuildAuditLogModelLike } from "./auditLogRepository.js";

const MODERATION_MEMORY_MS = 30_000;

type NamedResource = { id?: string | null; name?: string | null; type?: string | number | null } | null | undefined;
type EventUser = { id?: string | null | undefined; tag?: string | null | undefined; username?: string | null } | null | undefined;

interface AuditGuild {
  id?: string | null;
  fetchAuditLogs?: (options: { type: AuditLogEvent; limit: number }) => Promise<unknown>;
}

type GuildRef = { guild?: AuditGuild | null } | null | undefined;
type TimeoutMemberRef = { user?: EventUser; id?: string | null; communicationDisabledUntil?: Date | string | number | null } & { guild?: AuditGuild | null } | null | undefined;

function timeoutUntilMs(member: TimeoutMemberRef): number {
  const value = member?.communicationDisabledUntil;
  if (value === null || value === undefined) return 0;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

interface ModeratedTarget {
  action: "server-ban-added" | "server-member-kicked";
  actorId: string | null;
  auditId: string | null;
  at: number;
}

export interface ServerEventLogDeps {
  GuildAuditLogModel: GuildAuditLogModelLike;
  logger: LoggerFunction;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  memberRemoveDelayMs?: number;
  observeBotAction: (guildId: string, actorId: string, auditEntryId: string, kind: string, at: Date) => Promise<unknown>;
  observeMassModeration: (input: { guild: AuditGuild; actorId: string; auditId: string; targetId: string; action: "kick" | "ban"; at: number; reason: string | null }) => Promise<unknown>;
}

function labelResource(resource: NamedResource): string {
  return `${resource?.name ?? "necunoscut"} (${resource?.id ?? "?"})`;
}

function labelUser(user: EventUser): string {
  const name = user?.tag ?? user?.username;
  return name ? `${name} (${user?.id ?? "?"})` : `${user?.id ?? "necunoscut"}`;
}

function guildId(source: GuildRef): string | undefined {
  return idIfKnown(source?.guild?.id);
}

function targetId(source: { user?: EventUser } | NamedResource): string | undefined {
  if (!source) return undefined;
  if ("user" in source) return idIfKnown(source.user?.id);
  if ("id" in source) return idIfKnown(source.id);
  return undefined;
}

function actorLabel(entry: AuditEntry | null): string {
  return labelUser({ id: entry?.executorId, tag: entry?.executorName });
}

const LOGGED_ACTION_WINDOW_MS = 20_000;
const TIMEOUT_ROUNDING_MS = 1_000;

export function createServerEventLogRuntime(deps: ServerEventLogDeps) {
  const now = deps.now ?? timeNow;
  const sleep = deps.sleep ?? waitFor;
  const memberRemoveDelayMs = deps.memberRemoveDelayMs ?? 1_200;
  const moderatedTargets = new Map<string, ModeratedTarget>();

  function moderationKey(id: string, userId: string): string {
    return `${id}:${userId}`;
  }

  function rememberModeration(id: string | undefined, userId: string | undefined, event: ModeratedTarget): void {
    if (!id || !userId) return;
    for (const [key, known] of moderatedTargets) {
      if (now() - known.at > MODERATION_MEMORY_MS) moderatedTargets.delete(key);
    }
    moderatedTargets.set(moderationKey(id, userId), event);
  }

  function recentModeration(id: string, userId: string): ModeratedTarget | null {
    const key = moderationKey(id, userId);
    const event = moderatedTargets.get(key);
    if (!event) return null;
    if (now() - event.at <= MODERATION_MEMORY_MS) return event;
    moderatedTargets.delete(key);
    return null;
  }

  async function findAuditEntry(
    source: GuildRef,
    types: readonly AuditLogEvent[],
    expectedTargetId: string | undefined,
    eventTime: number,
    expected: Parameters<typeof mayHaveSet>[1] | null = null
  ): Promise<AuditEntry | null> {
    const guild = source?.guild;
    if (!guild?.fetchAuditLogs || !expectedTargetId) return null;
    return findChangeAuthor({
      guild, types, eventTime, wait: sleep,
      concerns: candidate => candidate.targetId === expectedTargetId
        && (expected === null || mayHaveSet(candidate, expected))
        && Math.abs(eventTime - candidate.createdTimestamp) <= LOGGED_ACTION_WINDOW_MS,
      reportFailure: error => deps.logger("WARN", "SERVER_EVENT_LOG", `Audit Log indisponibil pentru ${types.join(", ")}`, error)
    });
  }

  async function record(
    id: string | undefined,
    action: string,
    actorId: string | null,
    affectedId: string | undefined,
    details: string,
    at: number,
    auditId: string | null = null
  ): Promise<void> {
    if (!id) return;
    const bucket = Math.floor(at / 5_000);
    const operationId = auditId
      ? `server-event:${id}:audit:${auditId}`
      : `server-event:${id}:${action}:${affectedId || "none"}:${bucket}`;
    try {
      await recordServerAuditEntry(deps.GuildAuditLogModel, id, {
        userId: actorId,
        actorId,
        targetId: affectedId,
        action,
        details
      }, operationId);
    } catch (error) {
      deps.logger("ERROR", "SERVER_EVENT_LOG", `Nu am putut inregistra evenimentul ${action}`, error);
    }
    if (actorId && auditId) {
      try {
        await deps.observeBotAction(id, actorId, auditId, action, new Date(at));
      } catch (error) {
        deps.logger("WARN", "SERVER_EVENT_LOG", `Nu am putut corela evenimentul ${action} cu profilul botului monitorizat`, error);
      }
    }
  }

  async function recordResourceEvent(source: NamedResource & GuildRef, type: AuditLogEvent, action: string, resourceKind: string): Promise<void> {
    const id = guildId(source);
    const affectedId = targetId(source);
    const at = now();
    const audit = await findAuditEntry(source, [type], affectedId, at);
    const actorId = audit?.executorId ?? null;
    const suffix = resourceKind === "channel" ? `; tip=${source?.type ?? "?"}` : "";
    await record(id, action, actorId, affectedId, `${resourceKind}=${labelResource(source)}; actor=${actorLabel(audit)}${suffix}`, at, audit?.id ?? null);
  }

  async function recordModerationEvent(
    source: { user?: EventUser } & GuildRef,
    type: AuditLogEvent,
    action: "server-ban-added" | "server-ban-removed",
    remember: boolean
  ): Promise<void> {
    const id = guildId(source);
    const affectedId = targetId(source);
    const at = now();
    if (remember) rememberModeration(id, affectedId, { action: "server-ban-added", actorId: null, auditId: null, at });
    const audit = await findAuditEntry(source, [type], affectedId, at);
    const actorId = audit?.executorId ?? null;
    if (remember) rememberModeration(id, affectedId, { action: "server-ban-added", actorId, auditId: audit?.id ?? null, at: now() });
    await record(id, action, actorId, affectedId, `actor=${actorLabel(audit)}; tinta=${labelUser(source.user)}`, at, audit?.id ?? null);
    if (action === "server-ban-added") {
      await reportMassModeration(source, actorId, audit?.id ?? null, affectedId, "ban", at, audit?.reason ?? null);
    }
  }

  async function reportMassModeration(
    member: GuildRef,
    actorId: string | null,
    auditId: string | null,
    affectedId: string | undefined,
    action: "kick" | "ban",
    at: number,
    reason: string | null
  ): Promise<void> {
    const guild = member?.guild;
    if (!guild || !actorId || !affectedId) return;
    await deps.observeMassModeration({ guild, actorId, auditId: auditId ?? `${affectedId}:${at}`, targetId: affectedId, action, at, reason }).catch((error: unknown) => {
      deps.logger("ERROR", "SERVER_EVENT_LOG", `Protectia moderation-mass nu a putut numara un ${action}`, { guildId: guildId(member), actorId, targetId: affectedId, error: errorMessage(error) });
    });
  }

  async function handleGuildMemberRemove(member: { user?: EventUser } & GuildRef): Promise<void> {
    const id = guildId(member);
    const affectedId = targetId(member);
    if (!id || !affectedId) return;
    const removedAt = now();
    if (memberRemoveDelayMs > 0) await sleep(memberRemoveDelayMs);
    const recent = recentModeration(id, affectedId);
    if (recent?.action === "server-ban-added") return;
    const audit = await findAuditEntry(member, [AuditLogEvent.MemberBanAdd, AuditLogEvent.MemberKick], affectedId, removedAt);
    if (audit) {
      const kind = audit.type === AuditLogEvent.MemberBanAdd ? "ban" : "kick";
      const action = kind === "ban" ? "server-ban-added" : "server-member-kicked";
      const actorId = audit.executorId;
      rememberModeration(id, affectedId, { action, actorId, auditId: audit.id, at: now() });
      await record(id, action, actorId, affectedId, `actor=${actorLabel(audit)}; tinta=${labelUser(member.user)}`, removedAt, audit.id);
      await reportMassModeration(member, actorId, audit.id, affectedId, kind, removedAt, audit.reason);
      return;
    }
    await record(id, "server-member-left", null, affectedId, `actor=necunoscut; tinta=${labelUser(member.user)}`, removedAt);
  }

  async function handleGuildMemberTimeout(previous: TimeoutMemberRef, next: TimeoutMemberRef): Promise<void> {
    const id = guildId(next);
    const affectedId = idIfKnown(next?.user?.id ?? next?.id);
    if (!id || !affectedId) return;
    const before = timeoutUntilMs(previous);
    const after = timeoutUntilMs(next);
    const at = now();
    if (!(after > at) || after <= before) return;
    const audit = await findAuditEntry(next, [AuditLogEvent.MemberUpdate], affectedId, at, new Map([
      ["communication_disabled_until", value => Math.abs(new Date(textOf(value)).getTime() - after) <= TIMEOUT_ROUNDING_MS]
    ]));
    if (!audit) return;
    const actorId = audit.executorId;
    await record(id, "server-member-timeout", actorId, affectedId, `actor=${actorLabel(audit)}; tinta=${labelUser(next?.user)}; pana la ${new Date(after).toISOString()}`, at, audit.id);
  }

  return Object.freeze({
    handleGuildMemberTimeout,
    handleChannelCreate: (channel: NamedResource & GuildRef) =>
      recordResourceEvent(channel, AuditLogEvent.ChannelCreate, "server-channel-created", "channel"),
    handleChannelDelete: (channel: NamedResource & GuildRef) =>
      recordResourceEvent(channel, AuditLogEvent.ChannelDelete, "server-channel-deleted", "channel"),
    handleRoleCreate: (role: NamedResource & GuildRef) =>
      recordResourceEvent(role, AuditLogEvent.RoleCreate, "server-role-created", "role"),
    handleRoleDelete: (role: NamedResource & GuildRef) =>
      recordResourceEvent(role, AuditLogEvent.RoleDelete, "server-role-deleted", "role"),
    handleGuildMemberAdd: (member: { user?: EventUser } & GuildRef) =>
      record(guildId(member), "server-member-joined", "", targetId(member), `actor=necunoscut; tinta=${labelUser(member.user)}`, now()),
    handleGuildBanAdd: (ban: { user?: EventUser } & GuildRef) =>
      recordModerationEvent(ban, AuditLogEvent.MemberBanAdd, "server-ban-added", true),
    handleGuildBanRemove: (ban: { user?: EventUser } & GuildRef) =>
      recordModerationEvent(ban, AuditLogEvent.MemberBanRemove, "server-ban-removed", false),
    handleGuildMemberRemove
  });
}
