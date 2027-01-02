"use strict";

import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { YouTubeFilters } from "../../guild-config/youtubeSettingsTypes.js";
import type { InteractionPayload } from "./youtubeCommandTypes.js";
import type { GuildYoutubeErrorRecord } from "../youtubeErrorsRepository.js";
import { paginateTextLines } from "../../../shared/textPagination.js";
import { escapeInlineText } from "../../../shared/discordText.js";
import { msg, tr } from "../../../shared/language/botLanguage.js";
import { technicalText } from "../../../shared/language/operatorText.js";
import { discordTime } from "../../../shared/discordMoment.js";

const SHOWN_ERRORS = 5;

export function defaultFilters(settings: GuildSettings | null): Required<YouTubeFilters> {
  return {
    excludeShorts: settings?.youtubeFilters?.excludeShorts ?? true,
    excludeLives: settings?.youtubeFilters?.excludeLives ?? true,
    excludePremieres: settings?.youtubeFilters?.excludePremieres ?? true,
    minDurationSeconds: Number(settings?.youtubeFilters?.minDurationSeconds ?? 0)
  };
}

export function onOff(value: boolean): string {
  return value ? "ON" : "OFF";
}

function formatTime(value: Date | string | null | undefined): string {
  const time = value ? new Date(value).getTime() : 0;
  return Number.isFinite(time) && time > 0 ? discordTime(time, "R") : tr`niciodata`;
}

export const YOUTUBE_LIST_EMPTY = msg("Nu exista canale YouTube urmarite.");
export const YOUTUBE_ROUTES_EMPTY = msg("Nu exista rute speciale YouTube. Toate videoclipurile folosesc canalul principal.");

export function youTubeListLines(settings: GuildSettings | null): string[] {
  const channels = settings?.youtubeChannels || [];
  if (!channels.length) return [];
  const header = tr`Canale YouTube urmarite (${channels.length}):`;
  return [header, ...channels.map((channel, index) => {
    const error = channel.lastError?.message ? tr`, ultima eroare: ${escapeInlineText(technicalText(channel.lastError.message), 160)}` : "";
    return tr`${index + 1}. **${escapeInlineText(channel.channelName, 100)}** (\`${channel.channelId}\`) - ultima verificare ${formatTime(channel.lastCheckedAt)}${error}`;
  })];
}

export async function sendYouTubePages(
  interaction: { followUp?: (payload: InteractionPayload) => Promise<unknown> },
  safeEdit: (payload: InteractionPayload) => Promise<unknown>,
  ephemeralFlag: number,
  lines: readonly string[],
  emptyMessage: string
): Promise<unknown> {
  const pages = paginateTextLines(lines.length ? lines : [emptyMessage]);
  const first = await safeEdit({ content: pages[0] ?? "" });
  for (const page of pages.slice(1)) {
    if (interaction.followUp) await interaction.followUp({ content: page, flags: ephemeralFlag });
  }
  return first;
}

export function formatFilters(filters: Required<YouTubeFilters>): string {
  return [
    tr`filtru Shorts: ${onOff(filters.excludeShorts)}`,
    tr`filtru live: ${onOff(filters.excludeLives)}`,
    tr`filtru premiere: ${onOff(filters.excludePremieres)}`,
    tr`durata minima: ${filters.minDurationSeconds}s`
  ].join("\n");
}

function errorLine(error: GuildYoutubeErrorRecord): string {
  return `- ${formatTime(error.at)} **${escapeInlineText(error.channelName || error.channelId || tr`canal necunoscut`, 80)}**: ${escapeInlineText(error.message ? technicalText(error.message) : tr`fara detalii`, 160)}`;
}

export function formatYouTubeStatus(settings: GuildSettings | null, recentErrors: readonly GuildYoutubeErrorRecord[]): string {
  const channels = settings?.youtubeChannels || [];
  const lastChecked = channels
    .map(channel => channel.lastCheckedAt ? new Date(channel.lastCheckedAt).getTime() : 0)
    .reduce((latest, value) => Math.max(latest, value), 0);
  return [
    tr`notificari: ${onOff(settings?.youtubeNotificationsEnabled === true)}`,
    tr`canal Discord: ${settings?.youtubeNotificationChannelId ? `<#${settings.youtubeNotificationChannelId}>` : tr`neconfigurat`}`,
    tr`canale urmarite: ${channels.length}`,
    tr`rute speciale: ${(settings?.youtubeChannelRoutes || []).reduce((total, route) => total + route.discordChannelIds.length, 0)}`,
    tr`filtre titlu: ${settings?.youtubeTitleIncludeWords?.length || 0}`,
    tr`sablon mesaj: ${settings?.youtubeMessageTemplate ? tr`personalizat` : tr`implicit`}`,
    tr`ultima verificare: ${lastChecked > 0 ? discordTime(lastChecked, "R") : tr`niciodata`}`,
    formatFilters(defaultFilters(settings)),
    tr`erori recente: ${recentErrors.length}${recentErrors.length > SHOWN_ERRORS ? tr` (ultimele ${SHOWN_ERRORS})` : ""}`,
    ...recentErrors.slice(0, SHOWN_ERRORS).map(errorLine)
  ].join("\n");
}

export function youTubeRouteLines(settings: GuildSettings | null): string[] {
  const routes = settings?.youtubeChannelRoutes || [];
  if (!routes.length) return [];
  const channelNames = new Map((settings?.youtubeChannels || []).map(channel => [channel.channelId, channel.channelName]));
  return routes.map(route => {
    const destinations = route.discordChannelIds.map(channelId => `<#${channelId}>`).join(", ");
    return `- **${escapeInlineText(channelNames.get(route.channelId) || route.channelId, 100)}**: ${destinations || tr`fara destinatii`}`;
  });
}
