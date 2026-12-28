"use strict";

import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { matchesCommand } from "../command-registry/commandMatch.js";
import type {
  BaseChatInputInteraction
} from "./discordInteractionPorts.js";
import type { ConfigBackupRecord } from "../admin-records/adminRecordsTypes.js";
import type { GuildConfigurationSettings, GuildOperationalSettings, GuildSecuritySettings, GuildSettings } from "../guild-config/guildSettingsTypes.js";
type MongoFilter = Record<string, unknown>;
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { findNewestConfigBackup, type ConfigBackupModelLike } from "../admin-records/configBackupRepository.js";
import { countYoutubeErrors, type YoutubeErrorModelLike } from "../youtube/youtubeErrorsRepository.js";
import { countGuildDelayedJobs, countGuildQueuedJobs, DELAYED_JOB_MINUTES } from "../notifications/outboxRepository.js";
import { allYoutubeChannelsHaveDestination } from "../youtube/youtubeDeliveryPolicy.js";
import { countDeadLetters, type DeadLetterModelLike } from "../notifications/deadLetterRepository.js";
import { countUnresolvedNewAccountSends, type NewAccountAlertDeliveryModelLike } from "../command-security/bot-and-account-security/newAccountAlertDedup.js";
import { countChannelLockRecoveries, type ChannelLockRecoveryModelLike } from "../command-security/guards/channelLockRecoveryRepository.js";

import { errorDetail } from "../../shared/errors.js";
import { sendPaginatedEdit } from "../command-presentation/textPagination.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { type DeferredText, msg, tr, translated } from "../../shared/language/botLanguage.js";

type Logger = (level: string, context: string, message: string, meta?: unknown) => void;
type CommandLogEnd = (status?: string, extra?: Record<string, unknown>) => void;

interface MaintenanceGuild {
  id: string;
  channels?: { cache?: { has?(id: string): boolean } };
}

type ChannelExists = (channelId: string) => boolean;

type DiscordInteraction = BaseChatInputInteraction<MaintenanceGuild>;

interface CountModel {
  countDocuments(filter?: MongoFilter): Promise<number>;
}

interface MaintenanceDeps {
  logger: Logger;
  enforceCooldown(interaction: DiscordInteraction, command: string): Promise<boolean>;
  startCommandLog(interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>): CommandLogEnd;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: unknown): Promise<unknown>;
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  getOutboxPaused(): Promise<boolean>;
  NotificationOutboxModel: CountModel;
  GuildConfigBackupModel: Pick<ConfigBackupModelLike, "find">;
  GuildYoutubeErrorModel: Pick<YoutubeErrorModelLike, "countDocuments">;
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "countDocuments">;
  NewAccountAlertDeliveryModel?: Pick<NewAccountAlertDeliveryModelLike, "countDocuments">;
  ChannelLockRecoveryModel?: Pick<ChannelLockRecoveryModelLike, "countDocuments">;
  MessageFlags: { Ephemeral: number };
}

type MaintenanceContext = MaintenanceDeps;

interface MaintenanceModule {
  protection?: true;
  label: string | DeferredText;
  enabledField: keyof (GuildConfigurationSettings & GuildSecuritySettings);
  channelField: keyof (GuildConfigurationSettings & GuildSecuritySettings);
  lastErrorField?: keyof GuildOperationalSettings;
  hasDestination?: (settings: GuildSettings) => boolean;
  routedChannelIds?: (settings: GuildSettings) => string[];
}

const MAINTENANCE_MODULES: readonly MaintenanceModule[] = [
  { label: msg("update-uri"), enabledField: "subscribed", channelField: "notificationChannelId", lastErrorField: "updatesLastError" },
  { label: msg("reduceri"), enabledField: "discountsSubscribed", channelField: "discountChannelId", lastErrorField: "discountsLastError" },
  {
    label: "YouTube",
    enabledField: "youtubeNotificationsEnabled",
    channelField: "youtubeNotificationChannelId",
    hasDestination: allYoutubeChannelsHaveDestination,
    routedChannelIds: settings => (settings.youtubeChannelRoutes || []).flatMap(route => route.discordChannelIds)
  },
  { label: "future-release", enabledField: "futureReleaseSubscribed", channelField: "futureReleaseChannelId", lastErrorField: "futureReleaseLastError" },
  { label: "DLC", enabledField: "dlcSubscribed", channelField: "dlcChannelId", lastErrorField: "dlcLastError" },
  { label: "player-count", enabledField: "playerCountSubscribed", channelField: "playerCountChannelId", lastErrorField: "playerCountLastError" },
  { label: msg("rezumat zilnic"), enabledField: "digestEnabled", channelField: "digestChannelId", lastErrorField: "digestLastError" },
  { label: msg("alerte cont nou"), enabledField: "newAccountAlertsEnabled", channelField: "newAccountAlertChannelId" },
  { label: msg("protectie amenintari"), protection: true, enabledField: "threatProtectionEnabled", channelField: "threatAlertChannelId" },
  { label: "anti-raid", protection: true, enabledField: "antiRaidEnabled", channelField: "antiRaidAlertChannelId" },
  { label: "moderation-guard", protection: true, enabledField: "moderationGuardEnabled", channelField: "permissionRequestChannelId" },
  { label: msg("protectie reclame"), protection: true, enabledField: "adProtectionEnabled", channelField: "adAlertChannelId" }
];

function isOldBackup(newestBackup: ConfigBackupRecord | null, now: number): boolean {
  if (!newestBackup) return true;
  const newest = new Date(newestBackup.createdAt).getTime();
  if (!Number.isFinite(newest)) return true;
  return now - newest > 30 * 24 * 60 * 60 * 1000;
}

function issueLine(ok: boolean, label: string, detail: string): string {
  return `${ok ? "OK" : tr`ATENTIE`}: ${label} - ${detail}`;
}

function isModuleEnabled(settings: GuildSettings | null, module: MaintenanceModule): boolean {
  return Boolean(settings?.[module.enabledField]);
}

function isModuleChannelConfigured(settings: GuildSettings | null, module: MaintenanceModule): boolean {
  if (settings && module.hasDestination) return module.hasDestination(settings);
  return Boolean(settings?.[module.channelField]);
}

function isModuleChannelDeleted(settings: GuildSettings | null, module: MaintenanceModule, channelExists: ChannelExists): boolean {
  if (!settings) return false;
  return [settings[module.channelField], ...(module.routedChannelIds?.(settings) ?? [])]
    .some(channelId => typeof channelId === "string" && channelId.length > 0 && !channelExists(channelId));
}

const MAX_ERROR_DETAIL_CHARS = 200;

function readLastErrorMessage(value: unknown): string {
  if (value && typeof value === "object" && "message" in value) {
    const message = (value as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "";
}

function outboxLine(queued: number, delayed: number): string {
  if (queued < 0 || delayed < 0) return issueLine(false, "outbox", tr`nu am putut citi coada`);
  if (delayed > 0) {
    return issueLine(false, "outbox", tr`${queued} joburi in coada, din care ${delayed} intarziate (peste ${DELAYED_JOB_MINUTES} minute sau dupa o livrare esuata)`);
  }
  return issueLine(true, "outbox", queued > 0 ? tr`${queued} joburi in coada, in curs de livrare` : tr`0 joburi in coada`);
}

async function buildMaintenanceReport(deps: MaintenanceDeps, guildId: string, channelExists: ChannelExists = () => true): Promise<string> {
  const now = Date.now();
  const [settings, queued, delayed, paused, newestBackup, youtubeErrors, deadLetters, unresolvedAlertSends, lockRecoveries] = await Promise.all([
    deps.getGuildSettings(guildId),
    countGuildQueuedJobs(deps.NotificationOutboxModel, guildId).then(count => count, () => -1),
    countGuildDelayedJobs(deps.NotificationOutboxModel, guildId, now).then(count => count, () => -1),
    deps.getOutboxPaused().catch(() => null),
    findNewestConfigBackup(deps.GuildConfigBackupModel, guildId).then(found => ({ found }), () => null),
    countYoutubeErrors(deps.GuildYoutubeErrorModel, guildId),
    countDeadLetters(deps.GuildDeadLetterModel, guildId),
    deps.NewAccountAlertDeliveryModel ? countUnresolvedNewAccountSends(deps.NewAccountAlertDeliveryModel, guildId) : Promise.resolve(0),
    deps.ChannelLockRecoveryModel ? countChannelLockRecoveries(deps.ChannelLockRecoveryModel, guildId) : Promise.resolve(0)
  ]);
  const backupsOld = newestBackup === null || isOldBackup(newestBackup.found, now);
  const missingChannels = MAINTENANCE_MODULES
    .filter(module => isModuleEnabled(settings, module) && !isModuleChannelConfigured(settings, module))
    .map(module => module.label);
  const deletedChannels = MAINTENANCE_MODULES
    .filter(module => isModuleEnabled(settings, module) && isModuleChannelDeleted(settings, module, channelExists))
    .map(module => module.label);
  const channelProblems = [
    missingChannels.length > 0 ? tr`lipseste canalul pentru: ${missingChannels.join(", ")}` : "",
    deletedChannels.length > 0 ? tr`canalul configurat nu mai este accesibil botului pentru: ${deletedChannels.join(", ")}` : ""
  ].filter(Boolean);
  const channelsDetail = channelProblems.length === 0
    ? tr`toate modulele active au canalul configurat`
    : channelProblems.join("; ");
  const anyModuleActive = MAINTENANCE_MODULES.some(module => !module.protection && isModuleEnabled(settings, module));
  const moduleErrorLines = MAINTENANCE_MODULES.flatMap(module => {
    const field = module.lastErrorField;
    if (!field) return [];
    const message = readLastErrorMessage(settings?.[field]);
    return [issueLine(!message, translated(module.label), message.slice(0, MAX_ERROR_DETAIL_CHARS) || tr`fara ultima eroare salvata`)];
  });
  const lines = [
    "**Maintenance check**",
    issueLine(youtubeErrors === 0, tr`surse YouTube`, youtubeErrors === 0 ? tr`fara erori recente salvate` : tr`${youtubeErrors} erori recente`),
    ...moduleErrorLines,
    outboxLine(queued, delayed),
    issueLine(deadLetters === 0, "dead-letter", deadLetters === 0 ? tr`gol` : tr`${deadLetters} livrari esuate definitiv`),
    issueLine(
      unresolvedAlertSends === 0,
      tr`alerte cont nou nefinalizate`,
      unresolvedAlertSends < 0
        ? tr`nu am putut citi starea`
        : unresolvedAlertSends === 0
          ? tr`fara trimiteri cu stare nedeterminata`
          : tr`${unresolvedAlertSends} trimise cu stare nedeterminata (nu se retrimit; se inchid automat la urmatoarea pornire)`
    ),
    issueLine(
      lockRecoveries === 0,
      tr`recovery lock/unlock`,
      lockRecoveries < 0
        ? tr`nu am putut citi inregistrarile`
        : lockRecoveries === 0
          ? tr`fara divergente in asteptare`
          : tr`${lockRecoveries} canale cu divergenta Discord/persistenta, reincercate automat pana la convergenta`
    ),
    issueLine(paused === false, tr`drenare outbox`, paused === null ? tr`stare necunoscuta` : paused ? tr`pe pauza` : tr`activa`),
    issueLine(
      !backupsOld,
      tr`backup configuratie`,
      newestBackup === null
        ? tr`nu am putut citi backup-urile`
        : backupsOld ? tr`lipseste sau e mai vechi de 30 zile` : "recent"
    ),
    issueLine(channelProblems.length === 0, tr`canale notificari`, channelsDetail),
    issueLine(anyModuleActive, tr`notificari`, anyModuleActive ? tr`cel putin un modul de notificare este activ` : tr`niciun modul de notificare nu este activ`)
  ];
  return lines.join("\n");
}

function createMaintenanceInteractionHandler(deps: MaintenanceDeps) {
  async function handleMaintenance(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    if (!(await deps.enforceCooldown(interaction, "maintenance"))) return undefined;
    const endLog = deps.startCommandLog(interaction, "maintenance");
    await deps.safeDefer(interaction, true);
    const cache = interaction.guild?.channels?.cache;
    const report = await buildMaintenanceReport(deps, guildId, channelId => cache?.has?.(channelId) ?? true);
    endLog("ok");
    return sendPaginatedEdit(interaction, payload => deps.safeEdit(interaction, payload), report.split("\n"), { ephemeral: true });
  }

  return { handleMaintenance };
}

function isMaintenanceCommand(interaction: unknown): boolean {
  return matchesCommand(interaction, { commandNames: ["maintenance"] });
}

function buildMaintenanceCommandHandler(target: MaintenanceContext) {
  const handlers = createMaintenanceInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isMaintenanceCommand(interaction),
    handle: async (interaction) => {
      try {
        return await handlers.handleMaintenance(interaction);
      } catch (err: unknown) {
        target.logger("ERROR", "MAINTENANCE", "Eroare in /maintenance", errorDetail(err));
        const payload = { content: tr`Eroare: nu am putut genera sumarul de mentenanta.`, flags: target.MessageFlags.Ephemeral };
        try {
          if ((interaction.deferred || interaction.replied) && typeof interaction.followUp === "function") await interaction.followUp(payload);
          else if (typeof interaction.reply === "function") await interaction.reply(payload);
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default {
  createMaintenanceInteractionHandler,
  buildMaintenanceReport,
  MAINTENANCE_MODULES,
  buildCommandHandler: buildMaintenanceCommandHandler
};

export const MAINTENANCE_HANDLER_KEYS = [
  "ChannelLockRecoveryModel",
  "GuildConfigBackupModel",
  "GuildDeadLetterModel",
  "GuildYoutubeErrorModel",
  "MessageFlags",
  "NewAccountAlertDeliveryModel",
  "NotificationOutboxModel",
  "enforceCooldown",
  "getGuildSettings",
  "getOutboxPaused",
  "logger",
  "safeDefer",
  "safeEdit",
  "startCommandLog"
] as const;

export type MaintenanceKeysProof = Proven<ExactKeys<Parameters<typeof buildMaintenanceCommandHandler>[0], typeof MAINTENANCE_HANDLER_KEYS>>;
