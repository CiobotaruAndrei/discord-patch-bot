"use strict";

import type { LoggerFunction } from "../../../shared/logging.js";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";
import { dealPriceText } from "../../../domain/deals/comparablePrice.js";
import type {
  ChatInputInteraction,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CheerioAPI } from "cheerio";
import type { PriceValue } from "../../../shared/currencyTypes.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { DealInfo, FetchResult } from "../../../sources/sourceTypes.js";
import type { GameServerStatus } from "../../command-presentation/gameStatusEmbeds.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { selectBestDeal } from "./dealScoreInteractionHandler.js";
import type { DealPricePoint } from "../dealPriceHistoryService.js";
import { fetchGameDlcs } from "../../dlc/dlcSourceService.js";
import { errorDetail } from "../../../shared/errors.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { tr } from "../../../shared/language/botLanguage.js";

type DiscordInteraction = ChatInputInteraction<StringOption>;

interface GameOverviewDeps {
  logger: LoggerFunction;
  enforceCooldown(interaction: DiscordInteraction, command: string): Promise<boolean>;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: unknown): Promise<unknown>;
  findGameAndSuggestion(query: string, games: readonly GameConfig[]): { game: GameConfig | null; suggestion: GameConfig | null };
  executeFetchWithCircuitBreaker(game: GameConfig): Promise<FetchResult>;
  getDealsCacheData(currency: string): DealInfo[] | null;
  setDealsCache(currency: string, deals: DealInfo[]): void;
  fetchDeals(options: { currency: string }): Promise<DealInfo[]>;
  recordDealPriceSnapshots?(deals: readonly DealInfo[], fallbackCurrency: string, at?: Date): Promise<number>;
  readDealPriceHistory?(deal: DealInfo, fallbackCurrency: string, since: Date): Promise<DealPricePoint[]>;
  fetchSteamCurrentPlayers(appId: string | number): Promise<{ playerCount: number; success: boolean }>;
  fetchGameStatusSummary(game: GameConfig): Promise<GameServerStatus>;
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  getCurrencyConfig(code?: string): { cc: string };
  formatPrice(value: PriceValue, currencyCode?: string | null): string;
  httpReq(method: string, url: string, options?: Record<string, unknown>): Promise<{ data: unknown }>;
  safeCheerioLoad(html: unknown): CheerioAPI;
  DEFAULT_CURRENCY: string;
  MessageFlags: { Ephemeral: number };
}

function unavailable(reason = tr`Indisponibil`): string {
  return `⚪ ${reason}`;
}

function dealPrice(deal: DealInfo, deps: GameOverviewDeps, currency: string): string {
  const raw = deal.salePrice;
  const missing = raw === null || raw === undefined || (typeof raw === "string" ? !raw.trim() : !Number.isFinite(raw));
  return missing ? tr`indisponibil` : dealPriceText(deal, currency, deps.formatPrice);
}

function createGameOverviewHandler(deps: GameOverviewDeps) {
  async function loadDeals(currency: string): Promise<DealInfo[]> {
    const cached = deps.getDealsCacheData(currency);
    if (cached) return cached;
    const deals = await deps.fetchDeals({ currency });
    deps.setDealsCache(currency, deals);
    return deals;
  }

  async function loadDlc(game: GameConfig, currency: string): Promise<string[] | null> {
    if (!game.appId) return [];
    const outcome = await fetchGameDlcs(deps, game.appId, deps.getCurrencyConfig(currency).cc);
    if (outcome.status !== "ok") return null;
    return outcome.dlcs.slice(0, 3).map(item => `${item.name} — ${item.price || tr`Pret indisponibil`}`);
  }

  async function handle(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const query = String(interaction.options.getString("joc", true) || "").trim();
    if (!query) return interaction.reply?.({ content: tr`Eroare: trebuie sa specifici jocul.`, flags: deps.MessageFlags.Ephemeral });
    if (!(await deps.enforceCooldown(interaction, "game overview"))) return undefined;
    await deps.safeDefer(interaction);
    const { game, suggestion } = deps.findGameAndSuggestion(query, games);
    if (!game) return deps.safeEdit(interaction, suggestion ? tr`Nu am gasit jocul. Te refereai la **${suggestion.name}**?` : tr`Nu am gasit jocul.`);
    const settings = interaction.guild?.id ? await deps.getGuildSettings(interaction.guild.id) : null;
    const currency = String(settings?.currency || deps.DEFAULT_CURRENCY);
    const results = await Promise.allSettled([
      deps.executeFetchWithCircuitBreaker(game),
      loadDeals(currency),
      game.appId ? deps.fetchSteamCurrentPlayers(String(game.appId)) : Promise.resolve(null),
      deps.fetchGameStatusSummary(game),
      loadDlc(game, currency)
    ]);
    const update = results[0].status === "fulfilled" ? results[0].value : null;
    const deals = results[1].status === "fulfilled" ? results[1].value : [];
    const players = results[2].status === "fulfilled" ? results[2].value : null;
    const serverStatus = results[3].status === "fulfilled" ? results[3].value : null;
    const dlc = results[4].status === "fulfilled" ? results[4].value : null;
    const best = await selectBestDeal(deps, deals, game.name, currency);
    const deal = best?.deal ?? null;
    const scored = best?.scored ?? null;
    const watched = !Array.isArray(settings?.enabledGames) || settings.enabledGames.length === 0 || settings.enabledGames.includes(game.key);
    const updateText = update?.latest
      ? `[${String(update.latest.title || tr`Ultimul update`)}](${String(update.latest.link || game.url || "")})`
      : unavailable(update?.error ? tr`Sursa de update a esuat` : tr`Fara update disponibil`);
    const dealText = deal
      ? tr`**${deal.title || game.name}** — ${dealPrice(deal, deps, currency)} la ${deal.store || tr`magazin necunoscut`}`
      : unavailable(results[1].status === "fulfilled" ? tr`Fara oferta activa` : tr`Magazinele nu raspund acum`);
    const playerText = players?.success ? tr`🟢 ${players.playerCount.toLocaleString("en-US")} jucatori activi` : unavailable(game.appId ? tr`Player count indisponibil` : tr`Fara Steam appId`);
    const statusText = serverStatus ? `${serverStatus.state === "online" ? "🟢" : serverStatus.state === "unknown" ? "⚪" : "🟠"} ${serverStatus.label}` : unavailable(tr`Status indisponibil`);
    const dlcText = dlc?.length
      ? dlc.join("\n")
      : unavailable(!game.appId ? tr`Fara Steam appId` : dlc ? tr`Niciun DLC detectat` : tr`Pagina Steam nu a putut fi citita`);
    return deps.safeEdit(interaction, {
      embeds: [{
        title: `Game overview: ${game.name}`,
        color: 0x5865f2,
        thumbnail: game.thumbnail ? { url: game.thumbnail } : undefined,
        fields: [
          { name: tr`Ultimul update`, value: updateText, inline: false },
          { name: tr`Cea mai buna oferta`, value: dealText, inline: false },
          { name: "Deal score", value: scored ? `**${scored.score}/10** — ${scored.reasons.join(", ")}` : unavailable(), inline: false },
          { name: "Player count", value: playerText, inline: true },
          { name: "Server status", value: statusText, inline: true },
          { name: "Watchlist", value: watched ? tr`✅ Da` : tr`❌ Nu`, inline: true },
          { name: tr`DLC-uri recente`, value: dlcText, inline: false }
        ],
        footer: { text: tr`Sursele sunt izolate: o eroare nu ascunde datele obtinute din celelalte surse.` }
      }]
    });
  }

  return { handle };
}

function isGameOverview(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "game overview");
}

function buildGameOverviewHandler(target: GameOverviewDeps) {
  const overview = createGameOverviewHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isGameOverview(interaction),
    handle: async (interaction, games) => {
      try {
        return await overview.handle(interaction, games);
      } catch (error: unknown) {
        target.logger("ERROR", "GAME_OVERVIEW", "Eroare la /game overview", errorDetail(error));
        const payload = { content: tr`Eroare: overview-ul jocului nu este disponibil acum.`, flags: target.MessageFlags.Ephemeral };
        await Promise.resolve((interaction.deferred || interaction.replied) && interaction.followUp ? interaction.followUp(payload) : interaction.reply?.(payload)).catch(() => undefined);
        return handledCommandError(errorDetail(error));
      }
    }
  };
  return { overview, ...command };
}

export default { createGameOverviewHandler, buildCommandHandler: buildGameOverviewHandler };

export const GAME_OVERVIEW_HANDLER_KEYS = [
  "DEFAULT_CURRENCY",
  "MessageFlags",
  "enforceCooldown",
  "executeFetchWithCircuitBreaker",
  "fetchDeals",
  "fetchGameStatusSummary",
  "fetchSteamCurrentPlayers",
  "findGameAndSuggestion",
  "formatPrice",
  "getCurrencyConfig",
  "getDealsCacheData",
  "getGuildSettings",
  "httpReq",
  "logger",
  "readDealPriceHistory",
  "recordDealPriceSnapshots",
  "safeCheerioLoad",
  "safeDefer",
  "safeEdit",
  "setDealsCache"
] as const;

export type GameOverviewKeysProof = Proven<ExactKeys<Parameters<typeof buildGameOverviewHandler>[0], typeof GAME_OVERVIEW_HANDLER_KEYS>>;
