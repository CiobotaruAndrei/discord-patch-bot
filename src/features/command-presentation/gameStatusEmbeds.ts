"use strict";

import type { PriceValue } from "../../shared/currencyTypes.js";
import type { CommandColors } from "../command-cache/runtimeLimits.js";
import { dateNow, timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { serverStatusPageOf, serverStatusProviderOf, type GameServerState, type ServerStatusSource } from "../../sources/gameServerStatus.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { ChainableEmbed } from "./presentationContracts.js";
import { errorMessage } from "../../shared/errors.js";
import { dealEndLabel } from "../../domain/deals/dealEndDate.js";
import { tr } from "../../shared/language/botLanguage.js";
import { discordTime } from "../../shared/discordMoment.js";
import { steamStoreUrl } from "../../sources/steam/steamStoreLinks.js";

export interface GameServerStatus {
  state: GameServerState;
  label: string;
  detail: string;
  checkedAt: Date;
  statusUrl: string;
}

interface SteamPriceOverview {
  initial: number;
  final: number;
  discount_percent: number;
  currency?: string | undefined;
}

interface SteamAppDetails {
  type?: string;
  price_overview?: SteamPriceOverview | null | undefined;
  is_free?: boolean;
  name?: string;
  header_image?: string;
}

export interface GameStatusEmbedsDeps {
  EmbedBuilder: new () => ChainableEmbed;
  COLORS: CommandColors;
  logger: LoggerFunction;
  fetchServerStatus: ServerStatusSource["fetchServerStatus"];
  DEFAULT_CURRENCY: string;
  formatPrice: (value: PriceValue, currencyCode?: string) => string;
}

export function createGameStatusEmbeds({ EmbedBuilder, COLORS, logger, fetchServerStatus, DEFAULT_CURRENCY, formatPrice }: GameStatusEmbedsDeps) {
  function labelFor(state: GameServerState): string {
    if (state === "online") return tr`Online`;
    if (state === "maintenance") return tr`In mentenanta`;
    if (state === "degraded") return tr`Degradat`;
    return tr`Necunoscut`;
  }

  function statusPageOf(game: GameConfig): string {
    if (game.key === "valorant" || game.key === "lol") return "https://status.riotgames.com/";
    if (game.key === "minecraft") return "https://help.minecraft.net/hc/en-us/articles/360052646271-Minecraft-Server-Status";
    return String(game.url || game.baseUrl || "");
  }

  async function fetchGameStatusSummary(game: GameConfig): Promise<GameServerStatus> {
    const unknown = (detail: string, statusUrl: string): GameServerStatus =>
      ({ state: "unknown", label: labelFor("unknown"), detail, checkedAt: dateNow(), statusUrl });
    const provider = serverStatusProviderOf(game);
    if (!provider) return unknown(tr`Jocul nu are o sursa live de status integrata.`, statusPageOf(game));
    const statusUrl = serverStatusPageOf(provider);
    try {
      const { state, description, checkedAt } = await fetchServerStatus(provider);
      return { state, label: labelFor(state), detail: description || labelFor(state), checkedAt, statusUrl };
    } catch (err: unknown) {
      logger("WARN", "STATUS", `Esec la verificarea starii serverelor ${provider}`, errorMessage(err));
      return unknown(tr`Sursa de status nu a putut fi verificata.`, statusUrl);
    }
  }

  async function fetchGameStatus(game: GameConfig): Promise<ChainableEmbed> {
    const status = await fetchGameStatusSummary(game);
    const color = status.state === "online" ? COLORS.POSITIVE : status.state === "unknown" ? COLORS.INFO : COLORS.ERROR;
    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(tr`Status servere: ${game.name}`)
      .setDescription(`${tr`**Stare:** ${status.label}\n${status.detail}`}\n${tr`Ultima verificare: ${discordTime(status.checkedAt, "R")}`}`);
    if (status.statusUrl.startsWith("http")) embed.addFields({ name: tr`Sursa`, value: tr`[Verifica pagina oficiala](${status.statusUrl})` });
    if (game.thumbnail) embed.setThumbnail(game.thumbnail);
    return embed;
  }

  function buildSteamPriceEmbed(gameData: SteamAppDetails, appId: string | number, offerEndDate?: string | null, currency?: string): ChainableEmbed {
    const cur = gameData.price_overview?.currency || currency || DEFAULT_CURRENCY;
    const typeStr = gameData.type === "game" ? tr`Joc`
      : gameData.type === "dlc" ? tr`DLC / Extensie`
      : gameData.type === "music" ? tr`Coloana Sonora`
      : gameData.type === "demo" ? tr`Demo` : tr`Aplicatie/Bundle`;
    const priceOverview = gameData.price_overview;
    let embedDesc = tr`**Tip produs:** ${typeStr}\n\n`;
    let color = COLORS.DARK;

    const initialRaw = priceOverview ? Number(priceOverview.initial) : NaN;
    const finalRaw = priceOverview ? Number(priceOverview.final) : NaN;
    const pricesValid = Number.isFinite(initialRaw) && Number.isFinite(finalRaw);
    if (gameData.is_free) {
      embedDesc += tr`Acest titlu este in prezent **GRATUIT** (Free to Play).`;
      color = COLORS.FREE;
    } else if (!priceOverview || !pricesValid) {
      embedDesc += tr`Pretul nu este disponibil in acest moment.`;
    } else {
      const normalPrice = (initialRaw / 100).toFixed(2);
      const currentPrice = (finalRaw / 100).toFixed(2);
      const rawDiscount = Number(priceOverview.discount_percent);
      const discountPct = Number.isFinite(rawDiscount) && rawDiscount > 0
        ? rawDiscount
        : (initialRaw > finalRaw ? Math.round(((initialRaw - finalRaw) / initialRaw) * 100) : 0);
      if (discountPct > 0) {
        embedDesc += tr`Este o reducere activa de **${discountPct}%**!\n\n~~${formatPrice(normalPrice, cur)}~~ -> **${formatPrice(currentPrice, cur)}**`;
        embedDesc += tr`\n**Oferta expira la:** ${dealEndLabel({ endDateStr: offerEndDate }, timeNow()) ?? tr`necunoscut`}`;
        color = COLORS.ERROR;
      } else {
        embedDesc += tr`Nu este la reducere in acest moment.\n\nPret standard: **${formatPrice(normalPrice, cur)}**`;
        color = COLORS.SUCCESS;
      }
    }

    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(tr`Pret curent pe Steam: ${gameData.name ?? appId}`.slice(0, 256))
      .setURL(steamStoreUrl(appId))
      .setDescription(embedDesc);
    if (gameData.header_image) embed.setImage(gameData.header_image);
    return embed;
  }

  return { fetchGameStatus, fetchGameStatusSummary, buildSteamPriceEmbed };
}
