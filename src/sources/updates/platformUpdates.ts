import { firstPart } from "../../shared/firstPart.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { ConditionalGet } from "./updatesContracts.js";
import { requestOptionsFor, SOURCE_POLICIES } from "../sourcePolicies.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { HttpRequestOptions } from "../httpRequestTypes.js";
import type { NormalizedUpdate, PatchUpdate } from "../sourceTypes.js";
import { errorMessage } from "../../shared/errors.js";
import type { HttpReq, RssParserLike } from "./updateHelpers.js";
import { newestNewsItem } from "./newsFeedSelection.js";
import { decodeFortniteBlogResponse } from "../responseDecoders.js";
import { decodeMinecraftManifest, decodeRobloxVersion } from "../responseDecoders.js";
import { textFrom } from "../../shared/plainValues.js";

const FORTNITE_INDEX_PAGE = /^\s*Fortnite News\b/i;

function fortniteArticleTitle(cleanedTitle: string): string {
  return firstPart(cleanedTitle, " - ").trim();
}

interface PlatformUpdatesDeps {
  conditionalGet: ConditionalGet;
  rssParser: RssParserLike;
  normalizeUpdate: (data: PatchUpdate) => NormalizedUpdate;
  cleanText: (text: unknown) => string;
  stableUpdateId: (title: unknown, link: unknown) => string;
  fetchWithProxy: (targetUrl: string, options?: HttpRequestOptions) => Promise<string>;
  httpReq: HttpReq;
  logger: LoggerFunction;
}

function createPlatformUpdates(deps: PlatformUpdatesDeps) {
  async function fetchFortniteUpdate(): Promise<NormalizedUpdate> {
    const { fetchWithProxy, rssParser, httpReq, logger, normalizeUpdate, cleanText, stableUpdateId } = deps;
    try {
      const fortniteResponse = decodeFortniteBlogResponse(JSON.parse(await fetchWithProxy(
        "https://www.fortnite.com/api/blog/getPosts?postsPerPage=10&offset=0&locale=en-US",
        { timeout: SOURCE_POLICIES["platform-fortnite-blog"].timeoutMs }
      ) || "{}"));
      const posts = fortniteResponse.blogList || [];
      const valid = posts.flatMap(post => post.slug && post.slug.toLowerCase() !== "news" ? [{ ...post, slug: post.slug }] : []);
      const latest = valid.find((p) => /update|patch|\bv\d+/i.test(textFrom(p.title))) || valid[0];
      if (!latest) throw new Error("Nu am găsit postări valide");
      const title = cleanText(latest.title);
      const articleTitle = fortniteArticleTitle(title);
      return normalizeUpdate({
        id: latest.slug,
        ...(articleTitle ? { aliasIds: [stableUpdateId(articleTitle, "")] } : {}),
        title,
        link: `https://www.fortnite.com/news/${latest.slug}`,
        excerpt: cleanText(latest.shareDescription),
        thumbnail: "https://upload.wikimedia.org/wikipedia/commons/thumb/0/0e/FortniteLogo.svg/330px-FortniteLogo.svg.png",
        timestamp: latest.date
      });
    } catch (err) {
      logger("WARN", "SCRAPE", "Fortnite primary path a esuat, fallback la RSS Google News", errorMessage(err));
      const backupUrl = "https://news.google.com/rss/search?q=site:fortnite.com/news+when:90d&hl=en-US";
      const feed = await rssParser.parseString(textFrom((await httpReq("GET", backupUrl, requestOptionsFor("platform-rss-fallback"))).data));
      const first = newestNewsItem(feed.items || [], title => Boolean(title.trim()) && !FORTNITE_INDEX_PAGE.test(title));
      if (!first) throw new Error("Eșec total Fortnite.");
      const cleanTitle = fortniteArticleTitle(cleanText(first.title));
      if (!cleanTitle) throw new Error("Fortnite RSS fallback cu titlu gol dupa curatare.");
      return normalizeUpdate({
        id: stableUpdateId(cleanTitle, ""),
        title: cleanTitle,
        link: first.link,
        excerpt: "Update oficial Fortnite.",
        thumbnail: "https://upload.wikimedia.org/wikipedia/commons/thumb/0/0e/FortniteLogo.svg/330px-FortniteLogo.svg.png",
        timestamp: first.pubDate
      });
    }
  }

  async function conditionalGetFromMirrors(
    urls: string[],
    parse: (raw: unknown) => NormalizedUpdate | Promise<NormalizedUpdate>,
    options?: HttpRequestOptions
  ): Promise<NormalizedUpdate> {
    const { conditionalGet, logger } = deps;
    let lastErr: unknown = null;
    for (const [i, url] of urls.entries()) {
      try {
        return await conditionalGet(url, parse, options);
      } catch (err) {
        lastErr = err;
        const next = urls[i + 1];
        if (next !== undefined) {
          logger("WARN", "FETCH_UPDATES", `Mirror-ul ${url} a esuat, incerc ${next}`, errorMessage(err));
        }
      }
    }
    throw lastErr;
  }

  const MINECRAFT_MANIFEST_MIRRORS = [
    "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
    "https://launchermeta.mojang.com/mc/game/version_manifest_v2.json"
  ];

  const ROBLOX_CLIENT_VERSION_MIRRORS = [
    "https://clientsettings.roblox.com/v2/client-version/WindowsPlayer",
    "https://clientsettingscdn.roblox.com/v2/client-version/WindowsPlayer"
  ];

  async function fetchMinecraftUpdate(): Promise<NormalizedUpdate> {
    const { normalizeUpdate } = deps;
    return conditionalGetFromMirrors(MINECRAFT_MANIFEST_MIRRORS, (raw) => {
      const manifest = decodeMinecraftManifest(raw);
      const v = manifest.latest?.release;
      if (!v) throw new Error("Lipsă versiune JSON");
      return normalizeUpdate({
        id: v,
        title: `Minecraft ${v}`,
        link: `https://www.minecraft.net/en-us/article/minecraft-java-edition-${String(v).replace(/\./g, "-")}`,
        excerpt: `Versiunea ${v}`,
        thumbnail: "https://upload.wikimedia.org/wikipedia/commons/thumb/d/d8/Minecraft_cube.svg/330px-Minecraft_cube.svg.png",
        timestamp: manifest.versions?.find(version => version.id === v)?.releaseTime
      });
    }, requestOptionsFor("platform-minecraft-manifest"));
  }

  async function fetchRobloxUpdate(): Promise<NormalizedUpdate> {
    const { normalizeUpdate } = deps;
    return conditionalGetFromMirrors(ROBLOX_CLIENT_VERSION_MIRRORS, (raw) => {
      const versionInfo = decodeRobloxVersion(raw);
      const v = versionInfo.clientVersionUpload;
      if (!v) throw new Error("Lipsă versiune API");
      const release = versionInfo.version?.match(/^\d+\.(\d+)\./)?.[1];
      return normalizeUpdate({
        id: String(v),
        title: versionInfo.version ? `Roblox ${versionInfo.version}` : "Roblox Update",
        link: release
          ? `https://create.roblox.com/docs/release-notes/release-notes-${release}`
          : "https://create.roblox.com/docs/release-notes",
        excerpt: versionInfo.version ? `Versiunea ${versionInfo.version} (${v})` : `Versiunea ${v}`,
        thumbnail: "https://upload.wikimedia.org/wikipedia/commons/7/7e/Roblox_Logo_2022.jpg"
      });
    });
  }

  async function fetchRssUpdate(game: GameConfig): Promise<NormalizedUpdate> {
    const { conditionalGet, rssParser, normalizeUpdate, cleanText, stableUpdateId } = deps;
    const feedUrl = String(game.url || "");
    if (!feedUrl) throw new Error(`Sursa rss pentru ${game.key} nu are 'url' (feed).`);
    return conditionalGet(feedUrl, async (raw) => {
      const feed = await rssParser.parseString(textFrom(raw));
      const item = newestNewsItem(feed.items || [], () => true);
      if (!item) throw new Error(`Feed RSS gol pentru ${game.key}.`);
      const title = cleanText(item.title || "");
      if (!title) throw new Error(`Cel mai nou item RSS pentru ${game.key} nu are titlu.`);
      const link = item.link || feedUrl;
      const id = item.guid ? String(item.guid) : stableUpdateId(title, String(link));
      const excerpt = cleanText(String(item.contentSnippet || "")).slice(0, 300) || "Update RSS detectat.";
      return normalizeUpdate({
        id,
        title,
        link,
        excerpt,
        thumbnail: game.thumbnail,
        timestamp: item.pubDate
      });
    });
  }

  return { fetchFortniteUpdate, fetchMinecraftUpdate, fetchRobloxUpdate, fetchRssUpdate };
}

export { createPlatformUpdates };
