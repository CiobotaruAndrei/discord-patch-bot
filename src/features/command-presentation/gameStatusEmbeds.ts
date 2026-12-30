"use strict";

import { dateNow, timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { decodeHostedStatusResponse, decodeStatusPageResponse } from "../../sources/responseDecoders.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { ChainableEmbed } from "./presentationContracts.js";
import { errorMessage } from "../../shared/errors.js";
import { dealEndLabel } from "../../domain/deals/dealEndDate.js";
import { tr } from "../../shared/language/botLanguage.js";

interface HttpResponse<T = unknown> {
  data: T;
}

type GameServerState = "online" | "maintenance" | "degraded" | "unknown";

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
  currency?: string;
}

interface SteamAppDetails {
  type?: string;
  price_overview?: SteamPriceOverview | null;
  is_free?: boolean;
  name?: string;
  header_image?: string;
}

export interface GameStatusEmbedsDeps {
  EmbedBuilder: new () => ChainableEmbed;
  COLORS: Record<string, number>;
  logger: LoggerFunction;
  httpReq(method: string, url: string, options?: Record<string, unknown>): Promise<HttpResponse>;
  DEFAULT_CURRENCY: string;
  formatPrice(value: unknown, currencyCode?: string): string;
}

export function createGameStatusEmbeds({ EmbedBuilder, COLORS, logger, httpReq, DEFAULT_CURRENCY, formatPrice }: GameStatusEmbedsDeps) {
  function classifyIndicator(indicator: string): GameServerState {
    const normalized = indicator.toLowerCase();
    if (normalized === "none") return "online";
    if (normalized.includes("maintenance")) return "maintenance";
    if (normalized) return "degraded";
    return "unknown";
  }

  function labelFor(state: GameServerState): string {
    if (state === "online") return tr`Online`;
    if (state === "maintenance") return tr`In mentenanta`;
    if (state === "degraded") return tr`Degradat`;
    return tr`Necunoscut`;
  }

  function classifyHostedStatus(code: number | undefined): GameServerState {
    if (code === undefined) return "unknown";
    if (code === 100) return "online";
    return code === 200 ? "maintenance" : "degraded";
  }

  function readStatusPage(raw: unknown): { state: GameServerState; description?: string } {
    const { status } = decodeStatusPageResponse(raw);
    return { state: classifyIndicator(String(status?.indicator || "")), description: status?.description };
  }

  function readHostedStatus(raw: unknown): { state: GameServerState; description?: string } {
    const overall = decodeHostedStatusResponse(raw);
    return { state: classifyHostedStatus(overall.status_code), description: overall.status };
  }

  async function loadStatus(
    apiUrl: string,
    statusUrl: string,
    read: (raw: unknown) => { state: GameServerState; description?: string }
  ): Promise<GameServerStatus> {
    const checkedAt = dateNow();
    try {
      const response = await httpReq("GET", apiUrl);
      const { state, description } = read(response.data);
      return { state, label: labelFor(state), detail: description || labelFor(state), checkedAt, statusUrl };
    } catch (err: unknown) {
      logger("WARN", "STATUS", `Esec la verificarea ${apiUrl}`, errorMessage(err));
      return { state: "unknown", label: labelFor("unknown"), detail: tr`Sursa de status nu a putut fi verificata.`, checkedAt, statusUrl };
    }
  }

  async function fetchGameStatusSummary(game: GameConfig): Promise<GameServerStatus> {
    if (game.type === "epic_games") {
      return loadStatus("https://status.epicgames.com/api/v2/status.json", "https://status.epicgames.com/", readStatusPage);
    }
    if (game.key === "roblox") {
      return loadStatus("https://4277980205320394.hostedstatus.com/1.0/status/59db90dbcdeb2f04dadcf16d", "https://status.roblox.com/", readHostedStatus);
    }
    const statusUrl = game.key === "valorant" || game.key === "lol"
      ? "https://status.riotgames.com/"
      : game.key === "minecraft"
        ? "https://help.minecraft.net/hc/en-us/articles/360052646271-Minecraft-Server-Status"
        : String(game.url || game.baseUrl || "");
    return {
      state: "unknown",
      label: labelFor("unknown"),
      detail: tr`Jocul nu are o sursa live de status integrata.`,
      checkedAt: dateNow(),
      statusUrl
    };
  }

  async function fetchGameStatus(game: GameConfig): Promise<ChainableEmbed> {
    const status = await fetchGameStatusSummary(game);
    const color = status.state === "online" ? COLORS.POSITIVE : status.state === "unknown" ? COLORS.INFO : COLORS.ERROR;
    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(tr`Status servere: ${game.name}`)
      .setDescription(`${tr`**Stare:** ${status.label}\n${status.detail}`}\n${tr`Ultima verificare: <t:${Math.floor(status.checkedAt.getTime() / 1000)}:R>`}`);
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
      .setTitle(tr`Pret curent pe Steam: ${gameData.name}`.slice(0, 256))
      .setURL(`https://store.steampowered.com/app/${appId}`)
      .setDescription(embedDesc);
    if (gameData.header_image) embed.setImage(gameData.header_image);
    return embed;
  }

  return { fetchGameStatus, fetchGameStatusSummary, buildSteamPriceEmbed };
}
