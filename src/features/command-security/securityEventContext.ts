"use strict";

import type { SecurityMetricRecorder } from "../../shared/metricRecorderPorts.js";
import { AuditLogEvent } from "discord.js";
import { readAuditEntries } from "../../shared/auditLogReading.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import { type GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import { type BotRiskRoleLike } from "./bot-and-account-security/botRiskPolicy.js";
import { createThreatInspectionService } from "./threat-inspection/threatInspectionService.js";
import { sendInPages } from "../command-presentation/textPagination.js";
import type { DirectAttachment } from "../moderation/moderationInputPolicy.js";
import {
  type BotObservationModelLike
} from "./bot-and-account-security/botObservationRepository.js";
import { type NewAccountAlertClaim } from "./bot-and-account-security/newAccountAlertDedup.js";
import type { PermissionRequestModelLike } from "./permissions-and-delegation/permissionRequestRepository.js";
import type { DelegationSanctionContext } from "./permissions-and-delegation/permissionDelegationContext.js";
import { tr } from "../../shared/language/botLanguage.js";
import { numberOrNull, textOf, textOrNull } from "../../shared/unknownValues.js";
import { visibleMessage } from "../../shared/visibleMessage.js";

export type SecurityChannel = { id?: string; send?(payload: unknown): Promise<unknown> };
export type SendableSecurityChannel = SecurityChannel & { send(payload: unknown): Promise<unknown> };
type SecurityClient = { channels?: { fetch(channelId: string): Promise<SecurityChannel | null> | SecurityChannel | null } };
export type SecurityGuild = {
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
export type MessageEvent = {
  id?: string;
  guild?: { id?: string; ownerId?: string } | null;
  author?: { id?: string; tag?: string; bot?: boolean } | null;
  channel?: SecurityChannel | null;
  content?: string | null;
  attachments?: unknown;
  messageSnapshots?: unknown;
  createdTimestamp?: number;
  delete?(): Promise<unknown>;
};
type GuildModel = BotObservationModelLike;
export type SecurityRuntimeDeps = {
  PermissionRequestModel?: PermissionRequestModelLike;
  isRaidConfirmed?: (guildId: string) => Promise<boolean>;
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  client: SecurityClient;
  GuildModel: GuildModel;
  GuildAuditLogModel: GuildAuditLogModelLike;
  httpReq?: Parameters<typeof createThreatInspectionService>[0]["httpReq"];
  reputationScan?: Parameters<typeof createThreatInspectionService>[0]["reputationScan"];
  claimNewAccountAlert?: (guildId: string, userId: string) => Promise<NewAccountAlertClaim | null>;
  sanctionContext?: (guildId: string) => Promise<DelegationSanctionContext | null>;
  logger?: (level: string, context: string, message: string, meta?: unknown) => void;
  metrics?: SecurityMetricRecorder;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
};

const AUDIT_LOG_MATCH_WINDOW_MS = 60_000;
const AUDIT_LOG_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000];

export function ownerMention(ownerId: string | undefined): { prefix: string; allowedMentions: unknown } {
  return ownerId
    ? { prefix: `<@${ownerId}> `, allowedMentions: { parse: [], users: [ownerId] } }
    : { prefix: "", allowedMentions: { parse: [] } };
}

export async function alertChannel(deps: SecurityRuntimeDeps, channelId: string): Promise<SendableSecurityChannel> {
  const channel = await Promise.resolve(deps.client.channels?.fetch(channelId));
  const send = channel?.send;
  if (!channel || !send) throw new Error(`Canalul de securitate ${channelId} nu este disponibil.`);
  return { ...channel, send: payload => sendInPages(page => send.call(channel, page), payload) };
}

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

export function inspectedContent(message: MessageEvent): { text: string; attachments: DirectAttachment[] } {
  const { text, attachments } = visibleMessage(message);
  return {
    text,
    attachments: attachments.map(attachment => ({
      id: textOf(attachment.id),
      name: textOrNull(attachment.name),
      url: textOf(attachment.url),
      contentType: textOrNull(attachment.contentType),
      size: numberOrNull(attachment.size) ?? undefined
    }))
  };
}

export async function deleteThreatMessage(message: MessageEvent, metrics: SecurityMetricRecorder | undefined): Promise<string> {
  if (typeof message.delete !== "function") {
    metrics?.threatDeleteFailed();
    return tr`mesaj nesters: lipseste permisiunea sau operatia de stergere`;
  }
  try {
    await message.delete();
    metrics?.threatDeleted();
    return tr`mesaj sters`;
  } catch (error: unknown) {
    metrics?.threatDeleteFailed();
    const reason = error instanceof Error ? error.message : tr`eroare Discord necunoscuta`;
    return tr`mesaj nesters: ${reason}`;
  }
}
