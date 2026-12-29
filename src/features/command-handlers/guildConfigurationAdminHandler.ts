"use strict";

import { isCommand, matchesGuildCommand, receivedSubcommand, subcommandOf } from "../command-routing/commandMatch.js";
import type {
  BooleanOption,
  ChannelOption,
  ChatInputInteraction,
  PartialInteractionUserRef,
  SubcommandOption
} from "./discordInteractionPorts.js";
import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { CommandHandler } from "../command-routing/commandHandler.js";
import { setAdminAlertChannel } from "../guild-config/guildConfigRepository.js";
import { type ApprovalCancellationModel } from "../config-reset/guildConfigReset.js";
import type { GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import type { YoutubeErrorModelLike } from "../youtube/youtubeErrorsRepository.js";
import type { DeadLetterModelLike } from "../notifications/deadLetterRepository.js";

import type { OperationJournalModelLike } from "../../shared/operationJournalEngine.js";
import type { TransactionRunner } from "../../shared/transactionPort.js";
import { createOperationJournalRuntime, journalResourceVersion, OPERATION_PAYLOAD_SCHEMA_VERSION, RESET_CONFIG_KIND } from "../operation-journal/operationJournalRuntime.js";

import { handledCommandError } from "../admin-access/commandOutcome.js";
import { errorDetail } from "../../shared/errors.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { tr } from "../../shared/language/botLanguage.js";

type InteractionPayload = DiscordReplyPayload;
type Logger = (level: string, context: string, message: string, meta?: unknown) => void;

interface DiscordChannel {
  id: string;
}

type DiscordInteraction = ChatInputInteraction<SubcommandOption & BooleanOption & ChannelOption<DiscordChannel>> & { user?: PartialInteractionUserRef | null };

interface ChannelPermissions {
  viewChannel: boolean;
  sendMessages: boolean;
  embedLinks: boolean;
  readMessageHistory: boolean;
}

interface GuildConfigurationAdminDeps {
  GuildModel: {
    updateOne(
      filter: Record<string, unknown>,
      update: Record<string, unknown>,
      options?: Record<string, unknown>
    ): Promise<{ matchedCount?: number; modifiedCount?: number }>;
  };
  GuildAuditLogModel: GuildAuditLogModelLike;
  GuildYoutubeErrorModel: Pick<YoutubeErrorModelLike, "deleteMany">;
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "deleteMany">;
  OperationJournalModel: OperationJournalModelLike;
  transactionRunner?: TransactionRunner;
  PlayerCountWatchModel: { deleteMany(filter: Record<string, unknown>): Promise<unknown> };
  PermissionRequestModel: ApprovalCancellationModel;
  AdRequestModel: ApprovalCancellationModel;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: InteractionPayload): Promise<unknown>;
  checkChannelPermissions(interaction: DiscordInteraction, channelId: string): Promise<ChannelPermissions | null>;
  DEFAULT_CURRENCY: CurrencyCode;
  logger: Logger;
  MessageFlags: { Ephemeral: number };
}

type GuildConfigurationAdminContext = GuildConfigurationAdminDeps;

function createGuildConfigurationAdminHandler(deps: GuildConfigurationAdminDeps) {
  const {
    GuildModel, GuildAuditLogModel, GuildYoutubeErrorModel, GuildDeadLetterModel, OperationJournalModel,
    safeDefer, safeEdit,
    checkChannelPermissions, DEFAULT_CURRENCY, logger
  } = deps;

  const operationJournal = createOperationJournalRuntime({
    OperationJournalModel, GuildModel, GuildAuditLogModel, GuildYoutubeErrorModel, GuildDeadLetterModel,
    PlayerCountWatchModel: deps.PlayerCountWatchModel,
    approvalModels: [deps.PermissionRequestModel, deps.AdRequestModel], transactionRunner: deps.transactionRunner, logger
  });

  async function handleResetConfiguration(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    if (interaction.options.getBoolean("confirm", true) !== true) {
      return safeEdit(interaction, tr`Resetarea a fost anulata. Foloseste \`confirm:true\` numai daca vrei sa stergi toate setarile serverului.`);
    }
    await operationJournal.runJournaled(`${RESET_CONFIG_KIND}:${guildId}:${interaction.id || `${interaction.user?.id || "unknown"}:${Date.now()}`}`, RESET_CONFIG_KIND, {
      guildId,
      defaultCurrency: DEFAULT_CURRENCY,
      audit: {
        userId: interaction.user?.id || "",
        action: "reset_config",
        details: "Configuratia serverului a fost resetata la valorile implicite"
      }
    }, {
      schemaVersion: OPERATION_PAYLOAD_SCHEMA_VERSION,
      resourceKey: `guild-config:${guildId}`,
      resourceVersion: journalResourceVersion(interaction.id)
    });
    return safeEdit(interaction, tr`OK: configuratia serverului a fost resetata la valorile implicite. Lista de notificari nelivrate a fost stearsa, iar cererile de aprobare active au fost anulate; istoricul rapoartelor nu a fost sters, iar timeout-urile, mute-urile si canalele blocate active raman, ca sa le poti ridica. Avertismentele membrilor raman si ele, dar limita lor a revenit la 0: banul automat este oprit pana folosesti \`/warn ban-limit\`.`);
  }

  async function handleAdminAlerts(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const subcommand = subcommandOf(interaction, "admin-alerts", ["set", "off"]);
    if (subcommand === "off") {
      await setAdminAlertChannel(GuildModel, guildId, null);
      return safeEdit(interaction, tr`OK: alertele administrative Discord au fost oprite pentru acest server.`);
    }
    if (subcommand !== "set") {
      return safeEdit(interaction, tr`Eroare: subcomanda \`/admin-alerts ${receivedSubcommand(interaction)}\` nu este recunoscuta.`);
    }
    const channel = interaction.options.getChannel("channel", true);
    if (!channel?.id) return safeEdit(interaction, tr`Eroare: trebuie sa alegi un canal valid.`);
    const permissions = await checkChannelPermissions(interaction, channel.id);
    if (!permissions) {
      return safeEdit(interaction, tr`Eroare: nu am putut verifica permisiunile botului pe canalul ales.`);
    }
    const missing = [
      !permissions.viewChannel ? "View Channel" : "",
      !permissions.sendMessages ? "Send Messages" : "",
      !permissions.embedLinks ? "Embed Links" : ""
    ].filter(Boolean);
    if (missing.length) {
      return safeEdit(interaction, tr`Eroare: botului ii lipsesc permisiunile ${missing.join(", ")} pe <#${channel.id}>.`);
    }
    await setAdminAlertChannel(GuildModel, guildId, channel.id);
    return safeEdit(interaction, tr`OK: alertele administrative vor fi trimise in <#${channel.id}>.`);
  }

  async function handleGuildConfigurationAdmin(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await safeDefer(interaction, true);
    if (isCommand(interaction, "reset-config")) return handleResetConfiguration(interaction, guildId);
    return handleAdminAlerts(interaction, guildId);
  }

  return { handleGuildConfigurationAdmin };
}

function isGuildConfigurationAdminCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "reset-config", "admin-alerts");
}

function buildGuildConfigurationAdminCommandHandler(target: GuildConfigurationAdminContext) {
  const handlers = createGuildConfigurationAdminHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isGuildConfigurationAdminCommand(interaction),
    handle: async (interaction) => {
      try {
        return await handlers.handleGuildConfigurationAdmin(interaction);
      } catch (err: unknown) {
        target.logger("ERROR", "GUILD_CONFIG_ADMIN", "Eroare in comenzile administrative de configurare", errorDetail(err));
        const payload = { content: tr`Eroare: nu am putut actualiza configuratia serverului.`, flags: target.MessageFlags.Ephemeral };
        try {
          if ((interaction.deferred || interaction.replied) && typeof interaction.followUp === "function") {
            await interaction.followUp(payload);
          } else if (typeof interaction.reply === "function") {
            await interaction.reply(payload);
          }
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default {
  createGuildConfigurationAdminHandler,
  buildCommandHandler: buildGuildConfigurationAdminCommandHandler
};

export const CONFIGURATION_ADMIN_HANDLER_KEYS = [
  "AdRequestModel",
  "DEFAULT_CURRENCY",
  "GuildAuditLogModel",
  "GuildDeadLetterModel",
  "GuildModel",
  "GuildYoutubeErrorModel",
  "MessageFlags",
  "OperationJournalModel",
  "PermissionRequestModel",
  "PlayerCountWatchModel",
  "checkChannelPermissions",
  "logger",
  "safeDefer",
  "safeEdit",
  "transactionRunner"
] as const;

export type ConfigurationAdminKeysProof = Proven<ExactKeys<Parameters<typeof buildGuildConfigurationAdminCommandHandler>[0], typeof CONFIGURATION_ADMIN_HANDLER_KEYS>>;
