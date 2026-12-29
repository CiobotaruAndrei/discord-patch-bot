"use strict";

import type { LoggerFunction } from "../../../shared/logging.js";
import { matchesGuildCommand, receivedSubcommand, subcommandOf } from "../../command-routing/commandMatch.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import type {
  ChatInputInteraction,
  InteractionUserRef,
  PartialInteractionUserRef,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { DiscordReplyPayload } from "../../../shared/discordReplyPayload.js";
import type { FutureReleaseGameEntry } from "../../guild-config/gameListSettingsTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { sendPaginatedEdit } from "../../../shared/textPagination.js";
import { deleteFutureReleaseGame, listFutureReleaseGames, saveFutureReleaseGame, startFutureReleaseNotifications, stopFutureReleaseNotifications } from "../futureReleaseGamesRepository.js";
import { parseReleaseTimestamp } from "../../notifications/futureReleaseNotifications.js";
import { escapeInlineText, inlineCode, NO_MENTIONS } from "../../../shared/discordText.js";

import { errorDetail } from "../../../shared/errors.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { msg, tr, translated } from "../../../shared/language/botLanguage.js";

type InteractionPayload = DiscordReplyPayload;

interface DiscordChannel {
  id: string;
}

interface ChannelPermissions {
  sendMessages: boolean;
  embedLinks: boolean;
  readMessageHistory: boolean;
}

type DiscordInteraction = ChatInputInteraction<SubcommandOption & StringOption> & {
  channel?: DiscordChannel | null;
  client?: { user?: InteractionUserRef | null } | null;
  user?: PartialInteractionUserRef | null;
};

interface FutureReleaseDeps {
  GuildModel: Parameters<typeof saveFutureReleaseGame>[0];
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: InteractionPayload): Promise<unknown>;
  canSendEmbeds(channel: DiscordChannel | null | undefined, botId: string): boolean;
  listMissingChannelPerms(channel: DiscordChannel | null | undefined, botId: string): string[] | null;
  missingChannelPermsMessage(missing?: string[] | null): string;
  checkChannelPermissions(interaction: DiscordInteraction, channelId: string): Promise<ChannelPermissions | null>;
  makeActivationId(): string;
  logger: LoggerFunction;
  MessageFlags: { Ephemeral: number };
}

type FutureReleaseContext = FutureReleaseDeps;

function normalizeGameName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 120);
}

function releaseDateNote(writtenDate: string): string {
  if (!writtenDate || parseReleaseTimestamp(writtenDate) !== null) return "";
  return tr` Data scrisa nu contine o zi exacta (de exemplu \`25.12.2026\`), deci alertele cu 30, 7 si 1 zi inainte pornesc abia cand Steam anunta ziua lansarii.`;
}

function futureReleaseStateLine(settings?: GuildSettings | null): string {
  if (!settings?.futureReleaseSubscribed) return tr`Notificari: OFF`;
  if (!settings.futureReleaseChannelId) {
    return tr`Notificari: ON, dar canalul lipseste - ruleaza \`/future-release start\` ca sa il setezi`;
  }
  return tr`Notificari: ON in <#${settings.futureReleaseChannelId}>`;
}

const FUTURE_RELEASE_LIST_EMPTY = msg("Nu exista jocuri future-release urmarite pentru acest server.");

function futureReleaseListLines(entries: FutureReleaseGameEntry[], settings?: GuildSettings | null): string[] {
  if (!entries.length) return [translated(FUTURE_RELEASE_LIST_EMPTY)];
  const lines = entries.map(entry => {
    const release = entry.releaseDate ? tr`lansare: ${escapeInlineText(entry.releaseDate, 40)}` : tr`lansare: indisponibila`;
    const preorder = entry.preorderPrice ? tr`preorder: ${escapeInlineText(entry.preorderPrice, 80)}` : tr`preorder: indisponibil`;
    return `- ${inlineCode(entry.gameName, 120)} | ${release} | ${preorder}`;
  });
  return [futureReleaseStateLine(settings), tr`Jocuri future-release (${entries.length}/20):`, ...lines];
}

function createFutureReleaseInteractionHandler(deps: FutureReleaseDeps) {
  const {
    GuildModel, getGuildSettings, safeDefer, safeEdit,
    canSendEmbeds, listMissingChannelPerms, missingChannelPermsMessage, makeActivationId
  } = deps;

  async function handleAdd(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const gameName = normalizeGameName(String(interaction.options.getString("game", true) || ""));
    if (!gameName) return safeEdit(interaction, tr`Eroare: trebuie sa scrii numele jocului.`);
    const settings = await getGuildSettings(guildId);
    const existing = listFutureReleaseGames(settings);
    const previous = existing.find(entry => entry.gameName === gameName);
    if (!previous && existing.length >= 20) {
      return safeEdit(interaction, tr`Eroare: lista future-release poate avea maxim 20 de jocuri.`);
    }
    const writtenDate = String(interaction.options.getString("release-date") || "").trim().slice(0, 40);
    const { record, saved } = await saveFutureReleaseGame(GuildModel, guildId, {
      gameName,
      releaseDate: writtenDate || previous?.releaseDate || "",
      manualReleaseDate: writtenDate || previous?.manualReleaseDate || "",
      preorderPrice: String(interaction.options.getString("preorder-price") || previous?.preorderPrice || "").trim().slice(0, 80),
      addedBy: interaction.user?.id || ""
    });
    if (!saved) {
      return safeEdit(interaction, tr`Eroare: lista future-release poate avea maxim 20 de jocuri (o comanda concurenta a ocupat ultimul loc).`);
    }
    return safeEdit(interaction, tr`OK: \`${record.gameName}\` ${previous ? tr`era deja in lista future-release; am actualizat datele lui` : tr`a fost adaugat in lista future-release`}.${releaseDateNote(writtenDate)}`);
  }

  async function handleList(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const settings = await getGuildSettings(guildId);
    return sendPaginatedEdit(
      interaction,
      payload => safeEdit(interaction, payload),
      futureReleaseListLines(listFutureReleaseGames(settings), settings),
      { ephemeral: false, allowedMentions: NO_MENTIONS }
    );
  }

  async function handleDelete(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const gameName = normalizeGameName(String(interaction.options.getString("game", true) || ""));
    if (!gameName) return safeEdit(interaction, tr`Eroare: trebuie sa scrii numele jocului de sters.`);
    const deleted = await deleteFutureReleaseGame(GuildModel, guildId, gameName);
    return deleted
      ? safeEdit(interaction, tr`OK: \`${gameName}\` a fost sters din lista future-release.`)
      : safeEdit(interaction, tr`Nu am gasit \`${gameName}\` in lista future-release.`);
  }

  async function handleStart(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const botId = interaction.client?.user?.id;
    if (!botId || !canSendEmbeds(interaction.channel, botId)) {
      return safeEdit(interaction, missingChannelPermsMessage(botId ? listMissingChannelPerms(interaction.channel, botId) : null));
    }
    if (!interaction.channel?.id) return safeEdit(interaction, missingChannelPermsMessage());
    const activationId = makeActivationId();
    await startFutureReleaseNotifications(GuildModel, guildId, interaction.channel.id, activationId);
    return safeEdit(interaction, tr`OK: future-release este activ pe <#${interaction.channel.id}>. Botul foloseste lista din \`/future-release list\`.`);
  }

  async function handleStop(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    await stopFutureReleaseNotifications(GuildModel, guildId);
    return safeEdit(interaction, tr`OK: notificarile future-release au fost oprite pentru acest server.`);
  }

  async function handleFutureRelease(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const subcommand = subcommandOf(interaction, "future-release", ["add", "list", "delete", "start", "stop"]);
    await safeDefer(interaction, subcommand !== "list");
    if (subcommand === "add") return handleAdd(interaction, guildId);
    if (subcommand === "list") return handleList(interaction, guildId);
    if (subcommand === "delete") return handleDelete(interaction, guildId);
    if (subcommand === "start") return handleStart(interaction, guildId);
    if (subcommand === "stop") return handleStop(interaction, guildId);
    return safeEdit(interaction, tr`Eroare: subcomanda \`/future-release ${receivedSubcommand(interaction)}\` nu este recunoscuta.`);
  }

  return { handleFutureRelease };
}

function isFutureReleaseCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "future-release");
}

function buildFutureReleaseCommandHandler(target: FutureReleaseContext) {
  const handlers = createFutureReleaseInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isFutureReleaseCommand(interaction),
    handle: async (interaction) => {
      try {
        return await handlers.handleFutureRelease(interaction);
      } catch (err: unknown) {
        target.logger("ERROR", "FUTURE_RELEASE_COMMAND", "Eroare in /future-release", errorDetail(err));
        const payload = { content: tr`Eroare: nu am putut procesa comanda future-release.`, flags: target.MessageFlags.Ephemeral };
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
  createFutureReleaseInteractionHandler,
  futureReleaseListLines,
  buildCommandHandler: buildFutureReleaseCommandHandler
};

export const FUTURE_RELEASE_HANDLER_KEYS = [
  "GuildModel",
  "MessageFlags",
  "canSendEmbeds",
  "checkChannelPermissions",
  "getGuildSettings",
  "listMissingChannelPerms",
  "logger",
  "makeActivationId",
  "missingChannelPermsMessage",
  "safeDefer",
  "safeEdit"
] as const;

export type FutureReleaseKeysProof = Proven<ExactKeys<Parameters<typeof buildFutureReleaseCommandHandler>[0], typeof FUTURE_RELEASE_HANDLER_KEYS>>;
