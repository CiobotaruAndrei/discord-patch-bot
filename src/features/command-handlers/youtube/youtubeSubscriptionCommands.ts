"use strict";

import { escapeInlineText } from "../../../shared/discordText.js";
import type { YouTubeChannelSubscription } from "../../guild-config/youtubeSettingsTypes.js";
import type { DiscordInteraction, YouTubeInteractionDeps } from "./youtubeCommandTypes.js";
import { isRecentYouTubeVideo } from "../../youtube/youtubeDeliveryPolicy.js";
import {
  MAX_YOUTUBE_CHANNELS,
  addYouTubeChannelSubscription,
  removeYouTubeChannelSubscription
} from "../../youtube/youtubeGuildConfigRepository.js";

import { errorDetail } from "../../../shared/errors.js";
import { tr } from "../../../shared/language/botLanguage.js";

export function createYouTubeSubscriptionCommands(deps: YouTubeInteractionDeps) {
  const { GuildModel, getGuildSettings, resolveYouTubeChannel, fetchYouTubeFeed, seedSeenVideos, removeSeenChannel, safeEdit } = deps;

  async function rollbackSeenBaseline(guildId: string, channelId: string, why: string): Promise<void> {
    try {
      await removeSeenChannel(guildId, channelId);
    } catch (cleanupError) {
      deps.logger("WARN", "YOUTUBE_COMMAND", `Rollback-ul baseline-ului seen pentru canalul ${channelId} a esuat (${why}); pot ramane intrari seen orfane`, errorDetail(cleanupError));
    }
  }

  async function subscribe(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const input = interaction.options.getString("canal", true);
    if (!input) return safeEdit(interaction, tr`Eroare: trebuie sa introduci canalul YouTube.`);
    const settings = await getGuildSettings(guildId);
    const channels = settings?.youtubeChannels || [];
    if (channels.length >= MAX_YOUTUBE_CHANNELS) {
      return safeEdit(interaction, tr`Eroare: serverul a atins limita de ${MAX_YOUTUBE_CHANNELS} canale YouTube.`);
    }
    const resolved = await resolveYouTubeChannel(input);
    if (channels.some(channel => channel.channelId === resolved.channelId)) {
      return safeEdit(interaction, tr`Info: **${escapeInlineText(resolved.channelName, 100)}** este deja urmarit.`);
    }
    const videos = await fetchYouTubeFeed(resolved);
    const now = new Date();
    const olderVideos = videos.filter(video => !isRecentYouTubeVideo(video, now));
    await seedSeenVideos(guildId, resolved.channelId, olderVideos);
    const subscription: YouTubeChannelSubscription = {
      ...resolved,
      subscribedAt: now,
      lastCheckedAt: now,
      lastVideoId: videos[0]?.videoId || "",
      lastError: { message: "", channelId: null, at: null }
    };
    let outcome: Awaited<ReturnType<typeof addYouTubeChannelSubscription>>;
    try {
      outcome = await addYouTubeChannelSubscription(GuildModel, guildId, subscription);
    } catch (error) {
      await rollbackSeenBaseline(guildId, resolved.channelId, "salvarea abonarii a esuat");
      throw error;
    }
    if (outcome.alreadySubscribed) {
      return safeEdit(interaction, tr`Info: **${escapeInlineText(resolved.channelName, 100)}** este deja urmarit.`);
    }
    if (outcome.limitReached) {
      await rollbackSeenBaseline(guildId, resolved.channelId, "limita de canale a fost ocupata concurent");
      return safeEdit(interaction, tr`Eroare: serverul a atins limita de ${MAX_YOUTUBE_CHANNELS} canale YouTube (o comanda concurenta a ocupat ultimul loc).`);
    }
    return safeEdit(
      interaction,
      tr`OK: **${escapeInlineText(resolved.channelName, 100)}** a fost adaugat. Am ignorat ${olderVideos.length} videoclipuri mai vechi de o luna; cele recente pot fi livrate la prima activare.`
    );
  }

  async function unsubscribe(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const channelId = interaction.options.getString("canal", true);
    if (!channelId) return safeEdit(interaction, tr`Eroare: trebuie sa alegi un canal urmarit.`);
    const settings = await getGuildSettings(guildId);
    const channel = settings?.youtubeChannels?.find(item => item.channelId === channelId);
    const removed = await removeYouTubeChannelSubscription(GuildModel, guildId, channelId);
    if (!removed) {
      return safeEdit(interaction, tr`Info: canalul \`${channelId}\` nu era urmarit.`);
    }
    try {
      await removeSeenChannel(guildId, channelId);
    } catch (error) {
      deps.logger("WARN", "YOUTUBE_COMMAND", `Curatarea colectiei seen pentru canalul ${channelId} a esuat (best-effort, abonarea a fost deja scoasa)`, errorDetail(error));
    }
    return safeEdit(interaction, tr`OK: **${escapeInlineText(channel?.channelName || channelId, 100)}** nu mai este urmarit.`);
  }

  return { subscribe, unsubscribe };
}
