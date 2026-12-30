import { matchesCommandAnywhere, readInteractionSource, subcommandOf } from "../../command-routing/commandMatch.js";
import { findGameByName } from "../../../config/gameCatalog.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { SteamSearchItem } from "../../../sources/sourceTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { isValidPriceAlertThreshold } from "../../price-alerts/priceAlertRepository.js";
import { sendPaginatedEdit } from "../../../shared/textPagination.js";
import { readPriceWatch } from "../dealActionRow.js";
import {
  MAX_PERSONAL_PRICE_ALERTS, createPersonalPriceAlertRepository, watchedGameKey,
  type PersonalPriceAlert, type PersonalPriceAlertModelLike, type WatchedGame
} from "../personalPriceAlertRepository.js";
import type { ExactKeys, Proven } from "../../../shared/dependencyKeyContract.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { currentLanguage, inLanguage, tr } from "../../../shared/language/botLanguage.js";
import type { DiscordReplyPayload } from "../../command-routing/discordInteractionPorts.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

interface PersonalAlertInteraction {
  commandName?: string;
  customId?: string;
  guild?: { id: string } | null;
  user?: { id: string } | null;
  deferred?: boolean;
  replied?: boolean;
  options?: {
    getSubcommand(): string;
    getString(name: string, required?: boolean): string | null;
    getNumber(name: string, required?: boolean): number | null;
  };
  reply?(payload: DiscordReplyPayload): Promise<unknown>;
  followUp?(payload: DiscordReplyPayload): Promise<unknown>;
}

interface PersonalPriceAlertDeps {
  PersonalPriceAlertModel: PersonalPriceAlertModelLike;
  searchSteamGameByName(query: string, currency: string): Promise<SteamSearchItem[]>;
  chooseBestSteamMatch(items: SteamSearchItem[], query: string, options?: { forceGameOnly?: boolean }): SteamSearchItem | null;
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  enforceCooldown(interaction: PersonalAlertInteraction, command: string): Promise<boolean>;
  safeDefer(interaction: PersonalAlertInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: PersonalAlertInteraction, payload: DiscordReplyPayload): Promise<unknown>;
  formatPrice(value: string | number, currencyCode?: string | null): string;
  DEFAULT_CURRENCY: string;
}

const COMMAND = "personal-price-alert";

function buildCommandHandler(deps: PersonalPriceAlertDeps): CommandHandler<PersonalAlertInteraction> {
  const alerts = createPersonalPriceAlertRepository(deps.PersonalPriceAlertModel);

  function show(interaction: PersonalAlertInteraction, content: string): Promise<unknown> {
    return deps.safeEdit(interaction, { content, allowedMentions: { parse: [] } });
  }

  async function watchedGame(query: string, currency: string, games: readonly GameConfig[]): Promise<WatchedGame | null> {
    const known = findGameByName(games, query);
    if (known) return { name: known.name, appId: known.appId, aliases: known.aliases };
    const found = deps.chooseBestSteamMatch(await deps.searchSteamGameByName(query, currency), query, { forceGameOnly: true });
    return found?.id && found.name ? { name: found.name, appId: String(found.id) } : null;
  }

  async function watch(userId: string, game: WatchedGame, threshold: number, currency: string): Promise<string> {
    const existing = await alerts.ofUser(userId);
    const key = watchedGameKey(game);
    if (existing.length >= MAX_PERSONAL_PRICE_ALERTS && !existing.some(alert => alert.gameKey === key)) {
      return tr`Ai deja ${MAX_PERSONAL_PRICE_ALERTS} alerte personale, limita maxima. Sterge una cu \`/personal-price-alert remove\`.`;
    }
    await alerts.save({ userId, game, threshold, currency, language: currentLanguage() });
    return tr`Iti scriu in privat cand **${game.name}** ajunge la **${deps.formatPrice(threshold, currency)}** sau mai putin. Pastreaza activate mesajele private de la membrii serverului, altfel nu te pot anunta.`;
  }

  async function add(interaction: PersonalAlertInteraction, userId: string, games: readonly GameConfig[]): Promise<unknown> {
    const options = optionsOf(interaction, "personal-price-alert add");
    const query = options.text("joc").trim();
    const threshold = options.number("pret");
    if (!isValidPriceAlertThreshold(threshold)) return show(interaction, tr`Pretul trebuie sa fie mai mare decat 0.`);
    const chosenCurrency = options.textIfGiven("valuta");
    const guild = !chosenCurrency && interaction.guild ? await deps.getGuildSettings(interaction.guild.id) : null;
    const currency = String(chosenCurrency || guild?.currency || deps.DEFAULT_CURRENCY);
    const game = await watchedGame(query, currency, games);
    if (!game) return show(interaction, tr`Nu am gasit jocul \`${query}\` pe Steam. Verifica numele sau alege-l din lista.`);
    return show(interaction, await watch(userId, game, threshold, currency));
  }

  async function alertAddedWith(mine: readonly PersonalPriceAlert[], query: string, games: readonly GameConfig[]): Promise<PersonalPriceAlert | undefined> {
    const game = await watchedGame(query, deps.DEFAULT_CURRENCY, games);
    return game ? mine.find(item => item.gameKey === watchedGameKey(game)) : undefined;
  }

  async function remove(interaction: PersonalAlertInteraction, userId: string, games: readonly GameConfig[]): Promise<unknown> {
    const query = optionsOf(interaction, "personal-price-alert remove").text("joc").trim();
    const wanted = query.toLowerCase();
    const mine = await alerts.ofUser(userId);
    const alert = mine.find(item => item.gameKey === query || item.gameName.toLowerCase() === wanted)
      ?? (mine.length ? await alertAddedWith(mine, query, games) : undefined);
    return show(interaction, alert && await alerts.remove(userId, alert.gameKey)
      ? tr`Alerta pentru **${alert.gameName}** a fost stearsa.`
      : tr`Nu ai nicio alerta pentru \`${query}\`.`);
  }

  async function list(interaction: PersonalAlertInteraction, userId: string): Promise<unknown> {
    const mine = await alerts.ofUser(userId);
    if (!mine.length) return show(interaction, tr`Nu ai alerte personale de pret. Adauga una cu \`/personal-price-alert add\`.`);
    const lines = mine.map(alert => {
      const price = deps.formatPrice(alert.threshold, alert.currency);
      return `- **${alert.gameName.slice(0, 60)}**: ${alert.pausedAt ? tr`${price}, oprita` : price}`;
    });
    if (mine.some(alert => alert.pausedAt)) {
      lines.push(tr`Alertele oprite nu ti-au putut fi trimise in privat. Ramai pe un server unde este botul si permite mesajele private de la membrii lui, apoi adauga din nou una dintre ele: repornesc toate.`);
    }
    return sendPaginatedEdit(interaction, payload => deps.safeEdit(interaction, payload), lines, { allowedMentions: { parse: [] } });
  }

  async function watchFromButton(interaction: PersonalAlertInteraction, userId: string): Promise<unknown> {
    const request = readPriceWatch(interaction.customId ?? "");
    if (!request) return undefined;
    return inLanguage(request.language, async () => {
      if (!(await deps.enforceCooldown(interaction, COMMAND))) return undefined;
      await deps.safeDefer(interaction, true);
      const threshold = Math.round((request.price - 0.01) * 100) / 100;
      return isValidPriceAlertThreshold(threshold)
        ? show(interaction, await watch(userId, request.game, threshold, request.currency))
        : show(interaction, tr`Jocul are deja cel mai mic pret posibil.`);
    });
  }

  async function run(interaction: PersonalAlertInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const userId = interaction.user?.id ?? "";
    if (interaction.customId) return watchFromButton(interaction, userId);
    if (!(await deps.enforceCooldown(interaction, COMMAND))) return undefined;
    await deps.safeDefer(interaction, true);
    switch (subcommandOf(interaction, "personal-price-alert", ["add", "remove"])) {
      case "add": return add(interaction, userId, games);
      case "remove": return remove(interaction, userId, games);
      default: return list(interaction, userId);
    }
  }

  return {
    canHandle: interaction => {
      const route = readInteractionSource(interaction);
      return route.kind === "button" ? readPriceWatch(route.customId) !== null
        : matchesCommandAnywhere(interaction, COMMAND);
    },
    handle: async (interaction, games) => {
      try {
        return await run(interaction, games);
      } catch (error: unknown) {
        throw commandFailure(error, tr`Alerta personala nu a putut fi citita sau salvata acum. Reincearca peste cateva minute.`);
      }
    }
  };
}

export default { buildCommandHandler };

export const PERSONAL_PRICE_ALERT_HANDLER_KEYS = [
  "DEFAULT_CURRENCY", "PersonalPriceAlertModel", "chooseBestSteamMatch", "enforceCooldown", "formatPrice",
  "getGuildSettings", "safeDefer", "safeEdit", "searchSteamGameByName"
] as const;

export type PersonalPriceAlertKeysProof = Proven<ExactKeys<PersonalPriceAlertDeps, typeof PERSONAL_PRICE_ALERT_HANDLER_KEYS>>;
