import { createSteamDlcSource } from "../../sources/steam/steamDlcSource.js";
import { createYouTubeSource } from "../../sources/youtube/youtubeSource.js";
import type { SourceRegistryApi } from "../../sources/sourceRegistryFactory.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { FetchResult, NormalizedUpdate, ValidatedDealInfo } from "../../sources/sourceTypes.js";
import { catalogFor } from "../../config/gameCatalog.js";
import { chooseBestSteamMatch } from "../../sources/steam/steamGameChoice.js";
import { readRecording, recordedGames, type RecordedGame } from "./recordedResponses.js";
import { dateNow, timeNow } from "../../shared/clock.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";
import { describeValue } from "../../shared/plainValues.js";

const STORE_PAGE = "https://store.steampowered.com/app/381210";
const DAY_MS = 86_400_000;
const STORES = ["Steam", "Epic Games", "GOG"];
const YOUTUBE_CHANNEL_ID = "UCxxxxxxxxxxxxxxxxxxxxxx";

const YOUTUBE_FEED = `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><title>Canal de proba</title><yt:channelId>${YOUTUBE_CHANNEL_ID}</yt:channelId><author><name>Canal de proba</name><uri>https://www.youtube.com/channel/${YOUTUBE_CHANNEL_ID}</uri></author><entry><id>yt:video:aaaaaaaaaaa</id><yt:videoId>aaaaaaaaaaa</yt:videoId><yt:channelId>${YOUTUBE_CHANNEL_ID}</yt:channelId><title>Video</title><link rel="alternate" href="https://www.youtube.com/watch?v=aaaaaaaaaaa"/><published>2026-12-28T10:00:00+00:00</published><updated>2026-12-28T10:00:00+00:00</updated></entry></feed>`;

let games: readonly RecordedGame[] | undefined;

function storeGames(): readonly RecordedGame[] {
  return games ??= recordedGames(readRecording());
}

function storeGame(appId: string | number): RecordedGame | undefined {
  return storeGames().find(game => game.id === String(appId));
}

function dlcPage(url: string, text: string): string {
  const name = storeGame(/\/app\/(\d+)/.exec(url)?.[1] ?? "")?.name ?? "Joc de proba";
  return `<html><body><div class="apphub_AppName">${name}</div><a class="game_area_dlc_row" href="https://store.steampowered.com/app/1"><div class="game_area_dlc_name">DLC de proba${text}</div><div class="game_area_dlc_price">9,99€</div></a></body></html>`;
}

function updateOf(game: GameConfig, text: string): NormalizedUpdate {
  return {
    id: `update-${game.key}`, title: `Patch 1.2 ${game.name}${text}`, link: STORE_PAGE, excerpt: `Schimbari${text}`,
    fullText: `Text de proba. ${text}`.repeat(20), image: null, thumbnail: null, timestamp: dateNow().toISOString()
  };
}

function dealsIn(currency: string, text: string, count: number): ValidatedDealInfo[] {
  return Array.from({ length: count }, (_, index) => {
    const free = index % 4 === 3;
    const appId = String(381210 + index);
    return {
      id: `deal-${index}`, title: `${index === 0 ? "Dead by Daylight" : `Joc de proba ${index}`}${text}`, link: `https://store.steampowered.com/app/${appId}`,
      store: itemAt(STORES, index % STORES.length), appId, steamAppID: appId, normalPrice: "40.00", salePrice: free ? "0" : "10.00", savings: free ? "100" : "75",
      currency, totalReviews: 12_000, qualityScore: 88, popularityScore: 90, endsAt: new Date(timeNow() + DAY_MS * (index % 3 + 1)), endDateStr: "",
      enriched: true, thumbnail: null, image: null
    };
  });
}

export const OUTAGE = "simulated outage";
export type SourceCondition = "working" | "long-texts" | "down" | "live";

export function pageSourcesOver(httpReq: SourceRegistryApi["httpReq"], { safeCheerioLoad }: Pick<SourceRegistryApi, "safeCheerioLoad">) {
  const pages = { httpReq, safeCheerioLoad };
  return { httpReq, ...createYouTubeSource(pages), ...createSteamDlcSource({ ...pages, logger: () => undefined }) };
}

async function sourceIsDown(): Promise<never> {
  throw new Error(OUTAGE);
}

function stoppedSources(real: SourceRegistryApi): SourceRegistryApi {
  const failed = (game: GameConfig): FetchResult => ({ game, latest: null, error: OUTAGE, outcome: "transient-error" });
  return {
    ...real,
    fetchGameUpdate: sourceIsDown, fetchDeals: sourceIsDown, fetchSteamReviewData: sourceIsDown, fetchSteamAppPrices: sourceIsDown,
    findSteamGame: sourceIsDown, fetchSteamCurrentPlayers: sourceIsDown, fetchSteamLatestUpdateSize: sourceIsDown,
    fetchGameDlcs: sourceIsDown, resolveYouTubeChannel: sourceIsDown, fetchYouTubeFeed: sourceIsDown, fetchYouTubeVideoMetadata: sourceIsDown,
    fetchSteamPriceDetails: sourceIsDown, extractSteamOfferEndDate: sourceIsDown, httpReq: sourceIsDown, fetchWithProxy: sourceIsDown, fetchServerStatus: sourceIsDown,
    executeFetchWithCircuitBreaker: async game => failed(game),
    getLatestForAllGames: async games => games.map(failed),
    enrichDealData: async deal => deal
  };
}

export function createSimulatedSources(real: SourceRegistryApi, condition: SourceCondition): SourceRegistryApi {
  if (condition === "live") return real;
  if (condition === "down") return stoppedSources(real);
  const longTexts = condition === "long-texts";
  const text = longTexts ? " foarte lung *bold* `cod` @everyone <@&7>".repeat(12) : "";
  const resultOf = (game: GameConfig): FetchResult => ({ game, latest: updateOf(game, text), error: null, outcome: "ok" });
  return {
    ...real,
    fetchGameUpdate: async game => updateOf(game, text),
    executeFetchWithCircuitBreaker: async game => resultOf(game),
    getLatestForAllGames: async games => games.map(resultOf),
    fetchDeals: async options => dealsIn(options?.currency ?? "EUR", text, longTexts ? 60 : 6),
    enrichDealData: async deal => deal,
    fetchSteamReviewData: async () => ({ totalReviews: 12_345, qualityPercent: 87, success: true }),
    fetchSteamAppPrices: async (appIds, currency) => dealsIn(currency ?? "EUR", text, [...appIds].length),
    findSteamGame: async (tracked, query) => {
      const known = catalogFor(tracked).byKeyOrAlias(query);
      if (known) return known.appId ? { id: known.appId, name: known.name } : null;
      const found = chooseBestSteamMatch(storeGames().map(({ id, name }) => ({ id, name, type: "app" })), query);
      return found ? { id: requiredText(found.id), name: requiredText(found.name) } : null;
    },
    fetchSteamCurrentPlayers: async appId => ({ appId: String(appId), success: true, playerCount: 54_321 }),
    fetchSteamLatestUpdateSize: async () => ({ size: null, title: null, publishedAt: null, sourceUrl: null }),
    fetchSteamPriceDetails: async appId => {
      const details = storeGame(appId)?.details;
      if (!details || !longTexts) return details ?? null;
      return {
        ...details, name: `${describeValue(details.name)}${text}`,
        pc_requirements: { minimum: `<strong>Minimum:</strong><br><ul><li>OS: Windows 10${text}</li><li>Storage: 50 GB</li></ul>`, recommended: `<ul><li>Memory: 8 GB${text}</li></ul>` }
      };
    },
    extractSteamOfferEndDate: async () => null,
    ...pageSourcesOver(async (_method, url) => ({ data: /youtube/.test(url) ? YOUTUBE_FEED : dlcPage(url, text) }), real),
    fetchServerStatus: async () => ({ state: "degraded", description: `Probleme partiale${text}`, checkedAt: dateNow() }),
    fetchWithProxy: sourceIsDown
  };
}
