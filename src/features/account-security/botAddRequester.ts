import { AuditLogEvent } from "discord.js";
import { readAuditEntries } from "../../shared/auditLogReading.js";
import type { BotRiskRoleLike } from "./botRiskPolicy.js";

type SecurityGuild = {
  id?: string;
  ownerId?: string;
  roles?: { cache?: { size?: number } };
  fetchAuditLogs?(options: { type: AuditLogEvent; limit: number }): Promise<unknown>;
};
type MemberRoleCollection = { values(): IterableIterator<BotRiskRoleLike> };
export type GuildMemberEvent = {
  guild?: SecurityGuild | null;
  joinedTimestamp?: number;
  user?: { id?: string; tag?: string; bot?: boolean; createdTimestamp?: number; flags?: { has(flag: number): boolean } | null } | null;
  roles?: { cache?: MemberRoleCollection };
  kick?(reason?: string): Promise<unknown>;
};

const AUDIT_LOG_MATCH_WINDOW_MS = 60_000;
const AUDIT_LOG_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000];

async function botRequester(member: GuildMemberEvent, botId: string, eventTime: number): Promise<string | null> {
  const [entry] = await readAuditEntries(member.guild, [AuditLogEvent.BotAdd], eventTime, item =>
    item.targetId === botId && Math.abs(eventTime - item.createdTimestamp) <= AUDIT_LOG_MATCH_WINDOW_MS);
  return entry?.executorId ?? null;
}

export async function botRequesterWithRetry(
  member: GuildMemberEvent,
  botId: string,
  eventTime: number,
  wait: (ms: number) => Promise<void>
): Promise<string | null> {
  let requesterId = await botRequester(member, botId, eventTime);
  for (const delayMs of AUDIT_LOG_RETRY_DELAYS_MS) {
    if (requesterId) return requesterId;
    await wait(delayMs);
    requesterId = await botRequester(member, botId, eventTime);
  }
  return requesterId;
}

export function memberRoles(member: GuildMemberEvent): BotRiskRoleLike[] {
  return member.roles?.cache ? [...member.roles.cache.values()] : [];
}
