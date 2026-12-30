"use strict";

import { matchesGuildCommand, receivedSubcommand, subcommandOf } from "../../command-routing/commandMatch.js";
import type {
  ChatInputInteraction,
  InteractionUserRef,
  PartialInteractionUserRef,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { SteamSourceApi } from "../../../sources/sourceApis.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type { DiscordReplyPayload } from "../../../shared/discordReplyPayload.js";
import type { FutureReleaseGameEntry } from "../../guild-config/gameListSettingsTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { sendPaginatedEdit } from "../../../shared/textPagination.js";
import { deleteFutureReleaseGame, listFutureReleaseGames, saveFutureReleaseGame, startFutureReleaseNotifications, stopFutureReleaseNotifications } from "../futureReleaseGamesRepository.js";
import { parseReleaseTimestamp } from "../futureReleaseNotifications.js";
import { escapeInlineText, inlineCode, NO_MENTIONS } from "../../../shared/discordText.js";

import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { msg, tr, translated } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { errorMessage } from "../../../shared/errors.js";
import { refusal, success } from "../../../shared/commandReply.js";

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
  logger: LoggerFunction;
  findSteamGame: SteamSourceApi["findSteamGame"];
  fetchSteamPriceDetails: SteamSourceApi["fetchSteamPriceDetails"];
  DEFAULT_CURRENCY: string;
  GuildModel: Parameters<typeof saveFutureReleaseGame>[0];
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: InteractionPayload): Promise<unknown>;
  canSendEmbeds(channel: DiscordChannel | null | undefined, botId: string): boolean;
  listMissingChannelPerms(channel: DiscordChannel | null | undefined, botId: string): string[] | null;
  missingChannelPermsMessage(missing?: string[] | null): string;
  checkChannelPermissions(interaction: DiscordInteraction, channelId: string): Promise<ChannelPermissions | null>;
  makeActivationId(): string;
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
    GuildModel, logger, getGuildSettings, safeDefer, safeEdit, findSteamGame, fetchSteamPriceDetails, DEFAULT_CURRENCY,
    canSendEmbeds, listMissingChannelPerms, missingChannelPermsMessage, makeActivationId
  } = deps;

  async function followedOnSteam(gameName: string, games: readonly GameConfig[], currency: string): Promise<{ sourceAppId?: string; note: string }> {
    try {
      const found = await findSteamGame(games, gameName, currency);
      if (!found) return { note: tr` Nu l-am gasit inca pe Steam; notificarile il cauta din nou la fiecare verificare.` };
      const details = await fetchSteamPriceDetails(found.id, currency);
      const shownName = inlineCode(details?.name?.trim() || found.name, 120);
      return {
        sourceAppId: found.id,
        note: details?.release_date?.coming_soon === false
          ? tr` Pe Steam l-am gasit ca ${shownName}, care este deja lansat. Daca asteptai alt joc, sterge-l si scrie numele complet.`
          : tr` Pe Steam urmaresc ${shownName}.`
      };
    } catch (error) {
      logger("WARN", "FUTURE_RELEASE", `Cautarea pe Steam a esuat pentru ${gameName}`, errorMessage(error));
      return { note: tr` Steam nu raspunde acum; notificarile cauta jocul la urmatoarea verificare.` };
    }
  }

  async function handleAdd(interaction: DiscordInteraction, guildId: string, games: readonly GameConfig[]): Promise<unknown> {
    const gameName = normalizeGameName(optionsOf(interaction, "future-release add").text("game"));
    if (!gameName) throw refusal(tr`trebuie sa scrii numele jocului.`);
    const settings = await getGuildSettings(guildId);
    const existing = listFutureReleaseGames(settings);
    const previous = existing.find(entry => entry.gameName === gameName);
    if (!previous && existing.length >= 20) {
      throw refusal(tr`lista future-release poate avea maxim 20 de jocuri.`);
    }
    const writtenDate = (optionsOf(interaction, "future-release add").textIfGiven("release-date") ?? "").trim().slice(0, 40);
    const steam = await followedOnSteam(gameName, games, settings?.currency || DEFAULT_CURRENCY);
    const { record, saved } = await saveFutureReleaseGame(GuildModel, guildId, {
      gameName,
      releaseDate: writtenDate || previous?.releaseDate || "",
      manualReleaseDate: writtenDate || previous?.manualReleaseDate || "",
      preorderPrice: String(optionsOf(interaction, "future-release add").textIfGiven("preorder-price") || previous?.preorderPrice || "").trim().slice(0, 80),
      addedBy: interaction.user?.id || "",
      sourceAppId: steam.sourceAppId ?? previous?.sourceAppId ?? ""
    });
    if (!saved) {
      throw refusal(tr`lista future-release poate avea maxim 20 de jocuri (o comanda concurenta a ocupat ultimul loc).`);
    }
    return safeEdit(interaction, success(tr`\`${record.gameName}\` ${previous ? tr`era deja in lista future-release; am actualizat datele lui` : tr`a fost adaugat in lista future-release`}.${steam.note}${releaseDateNote(writtenDate)}`));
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
    const gameName = normalizeGameName(optionsOf(interaction, "future-release delete").text("game"));
    if (!gameName) throw refusal(tr`trebuie sa scrii numele jocului de sters.`);
    const deleted = await deleteFutureReleaseGame(GuildModel, guildId, gameName);
    return deleted
      ? safeEdit(interaction, success(tr`\`${gameName}\` a fost sters din lista future-release.`))
      : safeEdit(interaction, tr`Nu am gasit \`${gameName}\` in lista future-release.`);
  }

  async function handleStart(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const botId = interaction.client?.user?.id;
    if (!botId || !canSendEmbeds(interaction.channel, botId)) {
      throw refusal(missingChannelPermsMessage(botId ? listMissingChannelPerms(interaction.channel, botId) : null));
    }
    if (!interaction.channel?.id) throw refusal(missingChannelPermsMessage());
    const activationId = makeActivationId();
    await startFutureReleaseNotifications(GuildModel, guildId, interaction.channel.id, activationId);
    return safeEdit(interaction, success(tr`future-release este activ pe <#${interaction.channel.id}>. Botul foloseste lista din \`/future-release list\`.`));
  }

  async function handleStop(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    await stopFutureReleaseNotifications(GuildModel, guildId);
    return safeEdit(interaction, success(tr`notificarile future-release au fost oprite pentru acest server.`));
  }

  async function handleFutureRelease(interaction: DiscordInteraction, games: readonly GameConfig[] = []): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const subcommand = subcommandOf(interaction, "future-release", ["add", "list", "delete", "start", "stop"]);
    await safeDefer(interaction, subcommand !== "list");
    if (subcommand === "add") return handleAdd(interaction, guildId, games);
    if (subcommand === "list") return handleList(interaction, guildId);
    if (subcommand === "delete") return handleDelete(interaction, guildId);
    if (subcommand === "start") return handleStart(interaction, guildId);
    if (subcommand === "stop") return handleStop(interaction, guildId);
    throw refusal(tr`subcomanda \`/future-release ${receivedSubcommand(interaction)}\` nu este recunoscuta.`);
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
    handle: (interaction, games) => handlers.handleFutureRelease(interaction, games)
  };
  return { handlers, ...command };
}

export default {
  createFutureReleaseInteractionHandler,
  futureReleaseListLines,
  buildCommandHandler: buildFutureReleaseCommandHandler
};

export const FUTURE_RELEASE_HANDLER_KEYS = [
  "DEFAULT_CURRENCY",
  "GuildModel",
  "canSendEmbeds",
  "checkChannelPermissions",
  "fetchSteamPriceDetails",
  "findSteamGame",
  "getGuildSettings",
  "listMissingChannelPerms",
  "logger",
  "makeActivationId",
  "missingChannelPermsMessage",
  "safeDefer",
  "safeEdit"
] as const;

export type FutureReleaseKeysProof = Proven<ExactKeys<Parameters<typeof buildFutureReleaseCommandHandler>[0], typeof FUTURE_RELEASE_HANDLER_KEYS>>;
