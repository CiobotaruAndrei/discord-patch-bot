import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import { msg, tr, translated } from "../../shared/language/botLanguage.js";
import type { YouTubeChannelSubscription } from "../guild-config/youtubeSettingsTypes.js";
import type { YouTubeVideo } from "../../sources/youtube/youtubeTypes.js";
import { textFrom } from "../../shared/plainValues.js";

export const DEFAULT_YOUTUBE_MESSAGE_TEMPLATE = msg("Videoclip nou de la {channel}: {title}\n{url}");
export const YOUTUBE_BATCH_SIZE = 5;
export const YOUTUBE_BATCH_DELAY_MS = 10 * 60 * 1000;
const YOUTUBE_RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const YOUTUBE_TITLE_WORD_LIMIT = 50;
const DISCORD_CONTENT_LIMIT = 2000;

const CHANNEL_REFERENCE_PATTERN = /^<#!?(\d{5,30})>$|^(\d{5,30})$/;

export function renderYouTubeMessageTemplate(
  template: string | null | undefined,
  channel: YouTubeChannelSubscription,
  video: YouTubeVideo
): string {
  const selected = template?.trim() || translated(DEFAULT_YOUTUBE_MESSAGE_TEMPLATE);
  return selected
    .replaceAll("{channel}", () => channel.channelName)
    .replaceAll("{title}", () => video.title)
    .replaceAll("{url}", () => video.link)
    .slice(0, DISCORD_CONTENT_LIMIT);
}

export function normalizeYouTubeTitleWord(word: string): string {
  const normalized = word.trim().replace(/\s+/g, " ").toLocaleLowerCase("ro-RO");
  if (!normalized) throw new Error(tr`Cuvantul pentru filtrul de titlu nu poate fi gol.`);
  if (normalized.length > 100) throw new Error(tr`Cuvantul pentru filtrul de titlu poate avea cel mult 100 de caractere.`);
  return normalized;
}

export function videoPassesYouTubeTitleFilter(video: YouTubeVideo, words: string[] | null | undefined): boolean {
  const activeWords = (words || []).map(word => word.trim().toLocaleLowerCase("ro-RO")).filter(Boolean);
  if (!activeWords.length) return true;
  const title = video.title.toLocaleLowerCase("ro-RO");
  return activeWords.some(word => title.includes(word));
}

export const YOUTUBE_FUTURE_SKEW_MS = 5 * 60 * 1000;

export function isFutureYouTubeVideo(video: YouTubeVideo, now: Date): boolean {
  const publishedAt = Date.parse(video.publishedAt);
  if (!Number.isFinite(publishedAt)) return false;
  return publishedAt - now.getTime() > YOUTUBE_FUTURE_SKEW_MS;
}

export function isRecentYouTubeVideo(video: YouTubeVideo, now: Date): boolean {
  const publishedAt = Date.parse(video.publishedAt);
  if (!Number.isFinite(publishedAt)) return false;
  const age = now.getTime() - publishedAt;
  return age >= -YOUTUBE_FUTURE_SKEW_MS && age <= YOUTUBE_RECENT_WINDOW_MS;
}

export function isAnnounceableYouTubeVideo(channel: YouTubeChannelSubscription, video: YouTubeVideo, now: Date): boolean {
  if (!isRecentYouTubeVideo(video, now)) return false;
  return !channel.announceAfter || Date.parse(video.publishedAt) > new Date(channel.announceAfter).getTime();
}

export function parseDiscordChannelReference(value: string): string | null {
  const match = value.trim().match(CHANNEL_REFERENCE_PATTERN);
  return match ? textFrom(match[1] || match[2]) : null;
}

export const MAX_YOUTUBE_ROUTE_DESTINATIONS = 5;

export function allYoutubeChannelsHaveDestination(guild: GuildSettings): boolean {
  if (guild.youtubeNotificationChannelId) return true;
  const channels = guild.youtubeChannels || [];
  return channels.length > 0 && channels.every(channel => youtubeDestinationIds(guild, channel.channelId).length > 0);
}

export function youtubeDestinationIds(
  guild: GuildSettings,
  youtubeChannelId: string
): string[] {
  const route = (guild.youtubeChannelRoutes || []).find(item => item.channelId === youtubeChannelId);
  const routed = Array.from(new Set((route?.discordChannelIds || []).filter(Boolean)));
  if (routed.length) return routed.slice(0, MAX_YOUTUBE_ROUTE_DESTINATIONS);
  return guild.youtubeNotificationChannelId ? [guild.youtubeNotificationChannelId] : [];
}
