import type { LoggerFunction } from "../../shared/logging.js";
import type { ConditionalGet } from "./updatesContracts.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { HttpRequestOptions } from "../httpRequestTypes.js";
import type { NormalizedUpdate, PatchUpdate } from "../sourceTypes.js";
import { errorMessage } from "../../shared/errors.js";
import type { RssParserLike } from "./updateHelpers.js";
import { newestDriverRelease, newestVersion } from "./newsFeedSelection.js";
import { textFrom } from "../../shared/plainValues.js";

interface DriverFeed {
  vendor: string;
  versionPattern: RegExp;
  excerpt: string;
}

const AMD_VERSION = /Adrenalin Edition\s+(\d+(?:\.\d+)+)(?!.*\b(?:Legacy|Agility SDK)\b)/i;
const NVIDIA_GAME_READY_VERSION = /Game Ready Driver\s*\|?\s*(\d{3}\.\d{2})\b/i;
const NVIDIA_STUDIO_VERSION = /Studio Driver\s*\|?\s*(\d{3}\.\d{2})\b/i;
const INTEL_ARC_VERSION = /Arc GPU Graphics Drivers?\s+(\d{3}\.\d{4,})\s+WHQL\b/i;
const INTEL_PAGE_VERSION = /\b\d{2,3}\.\d+\.(\d{3}\.\d{4,})\b/g;
const INTEL_PAGE_HEADERS = { "User-Agent": "discord-patch-bot" };

function googleNewsUrl(query: string): string {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US`;
}

interface DriverUpdatesDeps {
  fetchWithProxy: (targetUrl: string, options?: HttpRequestOptions) => Promise<string>;
  conditionalGet: ConditionalGet;
  rssParser: RssParserLike;
  logger: LoggerFunction;
  normalizeUpdate: (data: PatchUpdate) => NormalizedUpdate;
  cleanText: (text: unknown) => string;
}

function createDriverUpdates(deps: DriverUpdatesDeps) {
  function parseDriverRssFeed(game: GameConfig, source: DriverFeed) {
    const { rssParser, normalizeUpdate, cleanText } = deps;
    return async (raw: unknown): Promise<NormalizedUpdate> => {
      const feed = await rssParser.parseString(textFrom(raw));
      const release = newestDriverRelease(feed.items || [], source.versionPattern);
      if (!release) throw new Error(`Eșec ${source.vendor}: RSS-ul nu contine nicio lansare de driver cu versiune in titlu.`);
      return normalizeUpdate({
        id: release.version,
        title: cleanText(release.item.title).split(" - ")[0],
        link: release.item.link,
        excerpt: source.excerpt,
        thumbnail: game.thumbnail,
        timestamp: release.item.pubDate
      });
    };
  }

  async function fetchAmdUpdate(game: GameConfig): Promise<NormalizedUpdate> {
    const { fetchWithProxy, conditionalGet, logger, normalizeUpdate } = deps;
    try {
      return await conditionalGet(
        googleNewsUrl('site:amd.com "AMD Software: Adrenalin Edition" release notes'),
        parseDriverRssFeed(game, { vendor: "AMD", versionPattern: AMD_VERSION, excerpt: "Update AMD.com." })
      );
    } catch (rssErr) {
      logger("WARN", "SCRAPE", "AMD RSS (sursa primara) a esuat — incerc pagina oficiala ca fallback", errorMessage(rssErr));
    }
    const rawContent = await fetchWithProxy("https://www.amd.com/en/support/download/drivers.html");
    const version = /Adrenalin Edition\s+(\d+(?:\.\d+)+)/i.exec(rawContent)?.[1];
    if (!version) throw new Error("Eșec AMD: RSS-ul primar a esuat, iar pagina oficiala nu expune versiunea in HTML static (regex `Adrenalin Edition X.Y.Z` fara match).");
    return normalizeUpdate({
      id: version,
      title: `AMD Radeon Adrenalin v${version}`,
      link: "https://www.amd.com",
      excerpt: "Driver disponibil.",
      thumbnail: game.thumbnail
    });
  }

  async function fetchIntelUpdate(game: GameConfig): Promise<NormalizedUpdate> {
    const { conditionalGet, logger, normalizeUpdate } = deps;
    const pageUrl = game.url;
    if (!pageUrl) throw new Error(`Eșec Intel (${game.key}): jocul nu are pagina oficiala configurata.`);
    try {
      return await conditionalGet(pageUrl, raw => {
        const versions = Array.from(textFrom(raw).matchAll(INTEL_PAGE_VERSION), ([, version = ""]) => version);
        const newest = newestVersion(versions);
        if (!newest) throw new Error(`pagina oficiala Intel (${game.key}) nu expune versiunea in HTML static.`);
        return normalizeUpdate({
          id: newest,
          title: `${game.name} v${newest}`,
          link: pageUrl,
          excerpt: `Versiune găsită: ${newest}`,
          thumbnail: game.thumbnail
        });
      }, { headers: INTEL_PAGE_HEADERS });
    } catch (pageErr) {
      if (game.key === "intelpro") throw pageErr;
      logger("WARN", "SCRAPE", `Pagina oficiala Intel a esuat pentru ${game.key} — incerc anunturile TechPowerUp`, errorMessage(pageErr));
    }
    return conditionalGet(
      googleNewsUrl('site:techpowerup.com "Arc GPU Graphics Drivers" WHQL'),
      parseDriverRssFeed(game, { vendor: "Intel", versionPattern: INTEL_ARC_VERSION, excerpt: "Driver Intel anuntat de TechPowerUp." })
    );
  }

  async function fetchNvidiaUpdate(g: GameConfig): Promise<NormalizedUpdate> {
    const { conditionalGet } = deps;
    const isStudio = g.key === "nvidiastudio";
    return conditionalGet(
      googleNewsUrl(`site:nvidia.com ${isStudio ? '"Studio Driver"' : '"Game Ready Driver"'} release`),
      parseDriverRssFeed(g, {
        vendor: "Nvidia",
        versionPattern: isStudio ? NVIDIA_STUDIO_VERSION : NVIDIA_GAME_READY_VERSION,
        excerpt: "Update nvidia.com detectat."
      })
    );
  }

  return { fetchAmdUpdate, fetchIntelUpdate, fetchNvidiaUpdate };
}

export { createDriverUpdates };
