import { AuditLogEvent } from "discord.js";
import { findChangeAuthor } from "../../shared/changeAuthor.js";
import type { BotRiskRoleLike } from "./botRiskPolicy.js";

type SecurityGuild = {
  id?: string;
  ownerId?: string;
  roles?: { cache?: { size?: number } };
  fetchAuditLogs?: (options: { type: AuditLogEvent; limit: number }) => Promise<unknown>;
};
type MemberRoleCollection = { values: () => IterableIterator<BotRiskRoleLike> };
export type GuildMemberEvent = {
  guild?: SecurityGuild | null;
  joinedTimestamp?: number;
  user?: { id?: string; tag?: string; bot?: boolean; createdTimestamp?: number; flags?: { has: (flag: number) => boolean } | null } | null;
  roles?: { cache?: MemberRoleCollection };
  kick?: (reason?: string) => Promise<unknown>;
};

export async function findBotRequester(
  member: GuildMemberEvent,
  botId: string,
  eventTime: number,
  wait: (ms: number) => Promise<void>
): Promise<string | null> {
  const author = await findChangeAuthor({
    guild: member.guild, types: [AuditLogEvent.BotAdd], eventTime, wait, concerns: entry => entry.targetId === botId
  });
  return author?.executorId ?? null;
}

export function memberRoles(member: GuildMemberEvent): BotRiskRoleLike[] {
  return member.roles?.cache ? [...member.roles.cache.values()] : [];
}
