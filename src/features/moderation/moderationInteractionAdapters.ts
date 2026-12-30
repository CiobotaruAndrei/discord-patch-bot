"use strict";

import { PermissionFlagsBits } from "discord.js";

import { timeNow } from "../../shared/clock.js";
import { isBanMissingError, isMemberMissingError } from "../../shared/errors.js";
import { MAX_TIMEOUT_DAYS, type ModerationBotPermission, type ModerationTarget } from "./moderationSanctionUseCase.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import { tr } from "../../shared/language/botLanguage.js";

export type ModerationUser = { id: string; username?: string; bot?: boolean; send?(payload: DiscordReplyPayload): Promise<unknown> };
type ModerationRole = { position?: number };
type ModerationMember = {
  id: string;
  user?: ModerationUser;
  roles?: { highest?: ModerationRole };
  communicationDisabledUntilTimestamp?: number | null;
  timeout?: (duration: number | null, reason?: string) => Promise<unknown>;
  kick?: (reason?: string) => Promise<unknown>;
  ban?: (options?: { reason?: string }) => Promise<unknown>;
  permissions?: { has(permission: ModerationBotPermission): boolean };
};
export type ModerationChannel = {
  id?: string;
  send?(payload: DiscordReplyPayload): Promise<unknown>;
  isTextBased?: () => boolean;
  permissionsFor?: (memberId: string) => { has(permission: bigint): boolean } | null;
};
export type ModerationGuild = {
  id: string;
  name?: string;
  ownerId?: string;
  members: { me?: ModerationMember | null; fetch(userId: string): Promise<ModerationMember> };
  bans?: {
    remove(userId: string, reason?: string): Promise<unknown>;
    fetch?(options: { user: string; force: boolean }): Promise<{ reason?: string | null }>;
    create?(userId: string, options?: { reason?: string }): Promise<unknown>;
  };
  channels?: { fetch(channelId: string): Promise<ModerationChannel | null> };
};
export type ModerationActorMember = { roles?: { highest?: ModerationRole } | readonly string[] | null };
type ModerationActor = { actorId: string | undefined; actorMember: ModerationActorMember | null | undefined };

export function parseDuration(value: string, maxDays: number = MAX_TIMEOUT_DAYS): number | null {
  const match = /^([1-9][0-9]{0,5})(s|m|h|d|w)$/i.exec(value.trim());
  if (!match) return null;
  const units: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
  const result = Number(match[1]) * units[match[2].toLowerCase()];
  return result > 0 && result <= maxDays * 86_400_000 ? result : null;
}

function highestRole(member: ModerationMember | null | undefined): number {
  return member?.roles?.highest?.position ?? 0;
}

function actorHighestRole(member: ModerationActorMember): number {
  const roles = member.roles;
  return roles && "highest" in roles ? roles.highest?.position ?? 0 : 0;
}

export function canActOn(guild: ModerationGuild, actor: ModerationActor, target: ModerationMember | null): boolean {
  if (!target || !actor.actorId) return false;
  if (target.id === actor.actorId || target.user?.bot || target.id === guild.ownerId) return false;
  if (actor.actorMember && actor.actorId !== guild.ownerId && actorHighestRole(actor.actorMember) <= highestRole(target)) return false;
  const me = guild.members.me;
  if (me && highestRole(me) <= highestRole(target)) return false;
  return true;
}

export function botHasPermission(guild: ModerationGuild, permission: ModerationBotPermission): boolean {
  return guild.members.me?.permissions?.has(permission) ?? false;
}

export function missingWarningChannelPermissions(channel: ModerationChannel, bot: ModerationMember | null | undefined): string[] {
  if (!channel.id || !bot || channel.isTextBased?.() === false || typeof channel.send !== "function") return [tr`canal text valid`];
  const permissions = channel.permissionsFor?.(bot.id);
  if (!permissions) return [tr`permisiuni verificabile`];
  const required: Array<[bigint, string]> = [
    [PermissionFlagsBits.ViewChannel, "View Channel"],
    [PermissionFlagsBits.SendMessages, "Send Messages"],
    [PermissionFlagsBits.EmbedLinks, "Embed Links"]
  ];
  return required.filter(([permission]) => permissions.has(permission) !== true).map(([, label]) => label);
}

function memberAsTarget(guild: ModerationGuild, actor: ModerationActor, member: ModerationMember): ModerationTarget {
  return {
    canAct: canActOn(guild, actor, member),
    canTimeout: typeof member.timeout === "function",
    canKick: typeof member.kick === "function",
    canBan: typeof member.ban === "function",
    isTimedOut: (member.communicationDisabledUntilTimestamp ?? 0) > timeNow(),
    timeout: (duration, reason) => member.timeout?.(duration, reason) ?? Promise.resolve(undefined),
    kick: reason => member.kick?.(reason) ?? Promise.resolve(undefined),
    ban: reason => member.ban?.({ reason }) ?? Promise.resolve(undefined)
  };
}

export function resolveTargetPort(
  guild: ModerationGuild,
  actor: ModerationActor,
  userId: string
): () => Promise<ModerationTarget | null> {
  return async () => {
    const member = await guild.members.fetch(userId).catch((error: unknown) => {
      if (isMemberMissingError(error)) return null;
      throw error;
    });
    return member ? memberAsTarget(guild, actor, member) : null;
  };
}

export function banAbsentPort(guild: ModerationGuild, userId: string): ((reason: string | undefined) => Promise<unknown>) | null {
  const bans = guild.bans;
  if (typeof bans?.create !== "function") return null;
  return async reason => bans.create?.(userId, { reason });
}

export function unbanPort(guild: ModerationGuild, userId: string): ((reason: string | undefined) => Promise<boolean>) | null {
  const bans = guild.bans;
  if (!bans?.remove) return null;
  return reason => bans.remove(userId, reason).then(() => true, (error: unknown) => {
    if (isBanMissingError(error)) return false;
    throw error;
  });
}
