"use strict";

import { createFailureLog, type FailureLog } from "../../../shared/failureLog.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { MessageFlags } from "discord.js";
import { isCommand, matchesGuildCommand } from "../../command-routing/commandMatch.js";
import { PermissionFlagsBits } from "discord.js";
import { buildSecurityStatus, renderSecurityStatus } from "../securityStatusModel.js";
import { mergeSecurityLog, renderSecurityLog } from "../securityLogModel.js";
import { createAdProtectionRepository } from "../../ad-protection/adProtectionRepository.js";
import { createRaidSnapshotRepository } from "../../anti-raid/raidSnapshotRepository.js";
import { antiRaidReadiness } from "../../protection-settings/protectionReadiness.js";
import { resolveProtectionChannel } from "../../protection-settings/securityChannelResolution.js";
import { moderationGuardReadiness, readinessGapsByProtection } from "../../moderation-guard/moderationGuardReadiness.js";
import { START_STOP_TOGGLE_FIELDS } from "../../protection-settings/securityCommandFields.js";

import { orderIncidents, toLogEntry } from "../securityIncidentContract.js";
import {
  projectAdAttempts,
  projectAdRequest,
  projectAuditEntry,
  projectPermissionRequest,
  projectRaidIncident
} from "../securityIncidentProjection.js";

import type { SecurityLogEntry, SecurityLogSource } from "../securityLogModel.js";
import type { SecurityStatusInput } from "../securityStatusModel.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { listServerAuditEntries } from "../../admin-records/auditLogRepository.js";
import { createRaidIncidentRepository } from "../../anti-raid/antiRaidIncidentRepository.js";
import { createPermissionRequestRepository } from "../../moderation-guard/permissionRequestRepository.js";
import { createProtectedResourceRepository } from "../../protected-resources/protectedResourceRepository.js";
import type { GuildAuditLogModelLike } from "../../admin-records/auditLogRepository.js";
import type { RaidIncidentModelLike } from "../../anti-raid/antiRaidIncidentRepository.js";
import type { PermissionRequestModelLike } from "../../moderation-guard/permissionRequestRepository.js";
import type { ProtectedResourceModelLike } from "../../protected-resources/protectedResourceRepository.js";
import type { AdAttemptModelLike, AdRequestModelLike } from "../../ad-protection/adProtectionRepository.js";
import type { RaidSnapshotModelLike } from "../../anti-raid/raidSnapshotRepository.js";
import type { GuildSettingsLike } from "../../protection-settings/securitySettingsContracts.js";
import type { SecurityInteraction } from "../../protection-settings/securityInteractionContracts.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

type SecurityOverviewGuild = NonNullable<SecurityInteraction["guild"]>;

export interface SecurityOverviewDeps {
  readLog: (guildId: string) => Promise<SecurityLogEntry[]>;
  readStatus: (guildId: string, guild?: SecurityOverviewGuild) => Promise<SecurityStatusInput>;
}

interface SecurityOverviewRequest {
  guildId: string;
  command: "security-log" | "security-status";
  source: SecurityLogSource | null;
  page: number;
  guild?: SecurityOverviewGuild;
}

export async function runSecurityOverview(
  request: SecurityOverviewRequest,
  deps: SecurityOverviewDeps
): Promise<string> {
  if (request.command === "security-status") {
    const input = await deps.readStatus(request.guildId, request.guild);
    return renderSecurityStatus(buildSecurityStatus(input));
  }

  const entries = mergeSecurityLog(await deps.readLog(request.guildId));
  const filtered = request.source ? entries.filter(entry => entry.source === request.source) : entries;
  return renderSecurityLog(filtered, request.page);
}

interface OverviewInteraction {
  commandName?: string;
  guild?: SecurityOverviewGuild | null;
  options?: {
    getString?: (name: string, required?: boolean) => string | null;
    getInteger?: (name: string, required?: boolean) => number | null;
  };
  isChatInputCommand?: () => boolean;
  deferReply?: (payload?: { flags?: number }) => Promise<unknown>;
  editReply?: (payload: { content: string; allowedMentions?: { parse: readonly never[] } }) => Promise<unknown>;
  reply: (payload: { content: string; flags: number; allowedMentions?: { parse: readonly never[] } }) => Promise<unknown>;
}

function isSecurityOverviewInteraction(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "security-log", "security-status");
}

function readOverviewRequest(interaction: OverviewInteraction): SecurityOverviewRequest | null {
  const guildId = interaction.guild?.id;
  if (!guildId) return null;
  const command = isCommand(interaction, "security-status") ? "security-status" : "security-log";
  const rawSource = optionsOf(interaction, "security-log").textIfGiven("sursa");
  const source = rawSource === "audit" || rawSource === "raid" || rawSource === "ad" || rawSource === "approval"
    ? rawSource
    : null;
  return { guildId, command, source, page: optionsOf(interaction, "security-log").integerIfGiven("pagina") ?? 1, guild: interaction.guild ?? undefined };
}

export interface SecurityOverviewContext {
  logger: LoggerFunction;
  GuildAuditLogModel: GuildAuditLogModelLike;
  RaidIncidentModel: RaidIncidentModelLike;
  PermissionRequestModel: PermissionRequestModelLike;
  ProtectedResourceModel: ProtectedResourceModelLike;
  RaidSnapshotModel: RaidSnapshotModelLike;
  AdRequestModel: AdRequestModelLike;
  AdAttemptModel: AdAttemptModelLike;
  getGuildSettings: (guildId: string) => Promise<GuildSettingsLike | null>;
}

const ALERT_CHANNEL_PERMISSIONS = [
  { flag: PermissionFlagsBits.ViewChannel, label: "View Channel" },
  { flag: PermissionFlagsBits.SendMessages, label: "Send Messages" },
  { flag: PermissionFlagsBits.EmbedLinks, label: "Embed Links" }
] as const;

function missingGuildPermission(guild: SecurityOverviewGuild, flag: bigint, label: string): string[] {
  return guild.members?.me?.permissions?.has(flag) === true ? [] : [label];
}

export async function liveReadinessGaps(
  settings: GuildSettingsLike | null,
  guild: SecurityOverviewGuild | undefined,
  failures: FailureLog
): Promise<Record<string, readonly string[]>> {
  if (!settings || !guild) return {};
  const result: Record<string, readonly string[]> = {};
  for (const [key, fields] of Object.entries(START_STOP_TOGGLE_FIELDS)) {
    if (settings[fields.enabled] !== true) continue;
    const missing: string[] = [];
    const channelId = resolveProtectionChannel(key, settings);
    if (channelId) {
      const channel = await guild.channels?.fetch(channelId).catch(failures.instead("guild.channels.fetch", null));
      const permissions = channel && guild.members?.me && channel.permissionsFor
        ? channel.permissionsFor(guild.members.me.id)
        : null;
      if (!channel) missing.push(tr`canalul configurat nu mai este accesibil`);
      else if (!permissions) missing.push(...ALERT_CHANNEL_PERMISSIONS.map(entry => entry.label));
      else missing.push(...ALERT_CHANNEL_PERMISSIONS.filter(entry => permissions.has(entry.flag) !== true).map(entry => entry.label));
    }
    if (key === "anti-raid" || key === "anti-raid-dry-run") missing.push(...antiRaidReadiness({ guild }));
    if (key === "moderation-guard") {
      const report = moderationGuardReadiness(guild.members?.me);
      for (const [subprotection, gaps] of Object.entries(readinessGapsByProtection(report))) {
        if (subprotection !== "moderation-guard") result[subprotection] = gaps;
      }
      missing.push(...new Set(report.flatMap(entry => entry.missing)));
    }
    if (key === "threat-protection" || key === "ad-protection") {
      missing.push(...missingGuildPermission(guild, PermissionFlagsBits.ManageMessages, "Manage Messages"));
    }
    result[key] = [...new Set(missing)];
  }
  return result;
}

export function composeSecurityOverviewDeps(target: SecurityOverviewContext): SecurityOverviewDeps {
  const failures = createFailureLog(target.logger, "SECURITY_OVERVIEW");
  const incidents = createRaidIncidentRepository(target.RaidIncidentModel);
  const approvals = createPermissionRequestRepository(target.PermissionRequestModel, failures);
  const resources = createProtectedResourceRepository(target.ProtectedResourceModel);
  const snapshots = createRaidSnapshotRepository(target.RaidSnapshotModel);
  const ads = createAdProtectionRepository(target.AdRequestModel, target.AdAttemptModel);

  return {
    readLog: async guildId => {
      const [audit, history, permissionRequests, adRequests, adAttempts] = await Promise.all([
        listServerAuditEntries(target.GuildAuditLogModel, guildId, 200),
        incidents.history(guildId, 200),
        approvals.list(guildId, {}, 200),
        ads.listRequests(guildId, 200),
        ads.listAttempts(guildId, 200)
      ]);
      return orderIncidents([
        ...audit.map(projectAuditEntry),
        ...history.map(projectRaidIncident),
        ...permissionRequests.map(projectPermissionRequest),
        ...adRequests.map(projectAdRequest),
        ...adAttempts.flatMap(projectAdAttempts)
      ]).map(toLogEntry);
    },

    readStatus: async (guildId, guild) => {
      const [settings, activeApprovals, protectedList, incident] = await Promise.all([
        target.getGuildSettings(guildId),
        approvals.countActive(guildId),
        resources.list(guildId),
        incidents.active(guildId)
      ]);
      const snapshot = incident ? await snapshots.read(incident._id) : null;
      return {
        settings,
        readinessGaps: await liveReadinessGaps(settings, guild, failures),
        activeApprovals,
        degradedResources: protectedList.filter(item => item.degraded).length,
        ownerInterventionOperations: snapshot?.operations.filter(operation => operation.status === "owner-intervention-required").length ?? 0,
        raidStage: incident?.stage ?? null
      };
    }
  };
}

export function buildCommandHandler(context: SecurityOverviewContext) {
  const target = composeSecurityOverviewDeps(context);
  return {
    canHandle: (interaction: unknown): boolean =>
      isSecurityOverviewInteraction(interaction),
    handle: async (interaction: OverviewInteraction): Promise<unknown> => {
      const request = readOverviewRequest(interaction);
      if (!request) return interaction.reply({ content: tr`Comanda este disponibila doar pe server.`, flags: MessageFlags.Ephemeral });
      const canDefer = typeof interaction.deferReply === "function" && typeof interaction.editReply === "function";
      if (canDefer) await interaction.deferReply?.({ flags: MessageFlags.Ephemeral });
      const send = (content: string): Promise<unknown> => (canDefer && interaction.editReply
        ? interaction.editReply({ content, allowedMentions: { parse: [] } })
        : interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }));
      try {
        const content = await runSecurityOverview(request, target);
        return await send(content);
      } catch (error: unknown) {
        throw commandFailure(error, tr`Starea de securitate nu poate fi citita acum. Verifica MongoDB si incearca din nou.`);
      }
    }
  };
}

export default { buildCommandHandler };

export const SECURITY_OVERVIEW_HANDLER_KEYS = [
  "GuildAuditLogModel",
  "RaidIncidentModel",
  "PermissionRequestModel",
  "ProtectedResourceModel",
  "RaidSnapshotModel",
  "AdRequestModel",
  "AdAttemptModel",
  "getGuildSettings",
  "logger"
] as const;

export type OverviewKeysProof = Proven<ExactKeys<Parameters<typeof buildCommandHandler>[0], typeof SECURITY_OVERVIEW_HANDLER_KEYS>>;
