"use strict";

import { dateNow } from "../../../shared/clock.js";
import { escapeInlineText } from "../../../shared/discordText.js";
import type { YouTubeChannelSubscription } from "../../guild-config/youtubeSettingsTypes.js";
import type { DiscordInteraction, YouTubeInteractionDeps } from "./youtubeCommandTypes.js";
import { followedYouTubeChannel } from "./followedYouTubeChannel.js";
import { isRecentYouTubeVideo } from "../youtubeDeliveryPolicy.js";
import {
  MAX_YOUTUBE_CHANNELS,
  addYouTubeChannelSubscription,
  removeYouTubeChannelSubscription
} from "../youtubeGuildConfigRepository.js";

import { errorDetail } from "../../../shared/errors.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { notice, refusal, success } from "../../../shared/commandReply.js";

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
    const input = optionsOf(interaction, "youtube subscribe").text("canal");
    const settings = await getGuildSettings(guildId);
    const channels = settings?.youtubeChannels || [];
    if (channels.length >= MAX_YOUTUBE_CHANNELS) {
      throw refusal(tr`serverul a atins limita de ${MAX_YOUTUBE_CHANNELS} canale YouTube.`);
    }
    const resolved = await resolveYouTubeChannel(input);
    if (channels.some(channel => channel.channelId === resolved.channelId)) {
      return safeEdit(interaction, notice(tr`**${escapeInlineText(resolved.channelName, 100)}** este deja urmarit.`));
    }
    const videos = await fetchYouTubeFeed(resolved);
    const now = dateNow();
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
      return safeEdit(interaction, notice(tr`**${escapeInlineText(resolved.channelName, 100)}** este deja urmarit.`));
    }
    if (outcome.limitReached) {
      await rollbackSeenBaseline(guildId, resolved.channelId, "limita de canale a fost ocupata concurent");
      throw refusal(tr`serverul a atins limita de ${MAX_YOUTUBE_CHANNELS} canale YouTube (o comanda concurenta a ocupat ultimul loc).`);
    }
    return safeEdit(
      interaction,
      success(tr`**${escapeInlineText(resolved.channelName, 100)}** a fost adaugat. Am ignorat ${olderVideos.length} videoclipuri mai vechi de o luna; cele recente pot fi livrate la prima activare.`)
    );
  }

  async function unsubscribe(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const input = optionsOf(interaction, "youtube unsubscribe").text("canal");
    const settings = await getGuildSettings(guildId);
    const channel = await followedYouTubeChannel(resolveYouTubeChannel, settings?.youtubeChannels, input);
    const channelId = channel?.channelId ?? input;
    const removed = await removeYouTubeChannelSubscription(GuildModel, guildId, channelId);
    if (!removed) {
      return safeEdit(interaction, notice(tr`canalul \`${channelId}\` nu era urmarit.`));
    }
    try {
      await removeSeenChannel(guildId, channelId);
    } catch (error) {
      deps.logger("WARN", "YOUTUBE_COMMAND", `Curatarea colectiei seen pentru canalul ${channelId} a esuat (best-effort, abonarea a fost deja scoasa)`, errorDetail(error));
    }
    return safeEdit(interaction, success(tr`**${escapeInlineText(channel?.channelName || channelId, 100)}** nu mai este urmarit.`));
  }

  return { subscribe, unsubscribe };
}
