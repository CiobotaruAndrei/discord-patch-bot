import { numberFrom, textFrom } from "../../shared/plainValues.js";

interface SteamNewsItem {
  title?: unknown;
  url?: unknown;
  tags?: unknown;
  feed_type?: unknown;
  feedname?: unknown;
  date?: unknown;
}

type PatchNoteRank = 0 | 1 | 2;

const PATCH_WORDS = new Set([
  "update", "updates", "patch", "patches", "hotfix", "hotfixes", "bugfix", "bugfixes",
  "fix", "fixes", "changelog", "changelogs", "notes", "balance"
]);
const RELEASE_WORDS = new Set([
  "season", "chapter", "launch", "release", "released", "rework", "maintenance", "version", "build"
]);
const OTHER_NEWS_WORDS = new Set([
  "community", "sale", "sales", "store", "merch", "tournament", "esports", "giveaway", "teaser", "trailer", "preview",
  "survey", "exhibit", "metrics", "bans", "report", "letter", "vision", "upcoming", "coming", "soon", "feedback",
  "beta", "trial", "stream", "livestream", "sweepstakes", "contest", "compensation", "expect", "planned", "watch",
  "save", "roundup"
]);
const NUMBERED_EDITIONS = new Set(["season", "vol", "volume", "chapter"]);
const VERSION_NUMBER = /^v?\d+(?:\.\d+)+[a-z]?$/;

function titleTokens(title: unknown): string[] {
  return textFrom(title).toLowerCase()
    .split(/[^a-z0-9.$€£%]+/)
    .map(token => token.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);
}

function namesVersion(tokens: readonly string[]): boolean {
  return tokens.some((token, index) => VERSION_NUMBER.test(token) && !NUMBERED_EDITIONS.has(tokens[index - 1] ?? ""));
}

export function rankSteamPatchNote(title: unknown, tags: unknown): PatchNoteRank {
  if (Array.isArray(tags) && tags.some(tag => textFrom(tag).toLowerCase() === "patchnotes")) return 2;
  const tokens = titleTokens(title);
  if (tokens.some(token => OTHER_NEWS_WORDS.has(token) || token.startsWith("announc"))) return 0;
  if (tokens.some(token => PATCH_WORDS.has(token)) || namesVersion(tokens)) return 2;
  return tokens.some(token => RELEASE_WORDS.has(token)) ? 1 : 0;
}

function isSteamArticleUrl(url: unknown): boolean {
  const v = textFrom(url).trim().toLowerCase();
  if (!v) return false;
  if (!v.startsWith("http")) return false;
  if (v.includes("steamstatic")) return false;
  if (v.includes("steamcdn")) return false;
  return true;
}

export function selectLatestSteamPatchNote<T extends SteamNewsItem>(items: readonly T[]): T | null {
  let best: { item: T; rank: PatchNoteRank; date: number } | null = null;
  for (const item of items) {
    const official = item.feed_type === 1 || item.feedname === "steam_community_announcements";
    if (!official || !isSteamArticleUrl(item.url)) continue;
    const rank = rankSteamPatchNote(item.title, item.tags);
    if (rank === 0) continue;
    const date = numberFrom(item.date) || 0;
    if (!best || rank > best.rank || (rank === best.rank && date > best.date)) best = { item, rank, date };
  }
  return best?.item ?? null;
}
