"use strict";

import { isCommand, matchesGuildCommand, receivedSubcommand, subcommandOf } from "../../command-routing/commandMatch.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { DiscordInteraction, YouTubeInteractionDeps } from "./youtubeCommandTypes.js";
import { createYouTubeSubscriptionCommands } from "./youtubeSubscriptionCommands.js";
import { createYouTubeNotifyCommands } from "./youtubeNotifyCommands.js";
import { YOUTUBE_FILTER_SUBCOMMANDS, createYouTubeFilterCommands } from "./youtubeFilterCommands.js";
import { YOUTUBE_LIST_EMPTY, formatYouTubeStatus, sendYouTubePages, youTubeListLines } from "./youtubePresentation.js";
import { listYoutubeErrors } from "../youtubeErrorsRepository.js";

import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { errorDetail, UserFacingError } from "../../../shared/errors.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { tr, translated } from "../../../shared/language/botLanguage.js";

type YouTubeContext = YouTubeInteractionDeps & {
  env?: { NOTIFICATION_OUTBOX_ENABLED?: boolean };
};

function createYouTubeInteractionHandler(deps: YouTubeInteractionDeps) {
  const { GuildYoutubeErrorModel, getGuildSettings, clearYouTubeErrors, safeDefer, safeEdit, MessageFlags } = deps;
  const subscriptionCommands = createYouTubeSubscriptionCommands(deps);
  const notifyCommands = createYouTubeNotifyCommands(deps);
  const filterCommands = createYouTubeFilterCommands(deps);

  async function handleYouTubeInteraction(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await safeDefer(interaction, true);
    if (isCommand(interaction, "youtube notify")) return notifyCommands.notify(interaction, guildId, subcommandOf(interaction, "youtube", ["channel", "on", "off", "status"]));
    if (isCommand(interaction, "youtube filter")) return filterCommands.filter(interaction, guildId, subcommandOf(interaction, "youtube", YOUTUBE_FILTER_SUBCOMMANDS));
    if (isCommand(interaction, "youtube add channel-route")) return notifyCommands.channelRoute(interaction, guildId, "add");
    if (isCommand(interaction, "youtube remove channel-route")) return notifyCommands.channelRoute(interaction, guildId, "remove");
    if (isCommand(interaction, "youtube channel-route list")) return notifyCommands.channelRoute(interaction, guildId, "list");
    if (isCommand(interaction, "youtube add title-filter")) return filterCommands.titleFilter(interaction, guildId, "add");
    if (isCommand(interaction, "youtube remove title-filter")) return filterCommands.titleFilter(interaction, guildId, "remove");
    if (isCommand(interaction, "youtube title-filter list")) return filterCommands.titleFilter(interaction, guildId, "list");
    if (isCommand(interaction, "youtube title-filter clear")) return filterCommands.titleFilter(interaction, guildId, "clear");
    if (isCommand(interaction, "youtube subscribe")) return subscriptionCommands.subscribe(interaction, guildId);
    if (isCommand(interaction, "youtube unsubscribe")) return subscriptionCommands.unsubscribe(interaction, guildId);
    if (isCommand(interaction, "youtube list")) return sendYouTubePages(interaction, payload => safeEdit(interaction, payload), MessageFlags.Ephemeral, youTubeListLines(await getGuildSettings(guildId)), translated(YOUTUBE_LIST_EMPTY));
    if (isCommand(interaction, "youtube status")) return safeEdit(interaction, formatYouTubeStatus(await getGuildSettings(guildId), await listYoutubeErrors(GuildYoutubeErrorModel, guildId)));
    if (isCommand(interaction, "youtube clear-errors")) {
      await clearYouTubeErrors(guildId);
      return safeEdit(interaction, tr`OK: istoricul local de erori YouTube a fost curatat.`);
    }
    return safeEdit(interaction, tr`Eroare: subcomanda \`/youtube ${receivedSubcommand(interaction)}\` nu este recunoscuta.`);
  }

  return { handleYouTubeInteraction };
}

function isYouTubeCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "youtube");
}

function buildYouTubeCommandHandler(target: YouTubeContext) {
  const handlers = createYouTubeInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isYouTubeCommand(interaction),
    handle: async interaction => {
      try {
        return await handlers.handleYouTubeInteraction(interaction);
      } catch (error) {
        if (!(error instanceof UserFacingError)) target.logger("ERROR", "YOUTUBE_COMMAND", "Eroare in comanda /youtube", errorDetail(error));
        const payload = {
          content: target.formatUserError(error, tr`Eroare la procesarea comenzii YouTube.`),
          flags: target.MessageFlags.Ephemeral
        };
        try {
          if ((interaction.deferred || interaction.replied) && interaction.followUp) {
            await interaction.followUp(payload);
          } else if (interaction.reply) {
            await interaction.reply(payload);
          }
        } catch {}
        return handledCommandError(errorDetail(error));
      }
    }
  };
  return { handlers, ...command };
}

export default {
  createYouTubeInteractionHandler,
  buildCommandHandler: buildYouTubeCommandHandler
};

export const YOUTUBE_HANDLER_KEYS = [
  "OperationJournalModel",
  "GuildModel",
  "GuildYoutubeErrorModel",
  "MessageFlags",
  "checkChannelPermissions",
  "clearYouTubeErrors",
  "env",
  "fetchYouTubeFeed",
  "formatUserError",
  "getGuildSettings",
  "logger",
  "removeSeenChannel",
  "resolveYouTubeChannel",
  "safeDefer",
  "safeEdit",
  "seedSeenVideos"
] as const;

export type YoutubeKeysProof = Proven<ExactKeys<Parameters<typeof buildYouTubeCommandHandler>[0], typeof YOUTUBE_HANDLER_KEYS>>;
