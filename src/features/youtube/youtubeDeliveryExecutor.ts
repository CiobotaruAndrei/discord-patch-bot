"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { NotificationDiscordClient, ResolveOutboundChannelResult } from "../notification-delivery/outboundChannel.js";
import { announcedVideo } from "../notification-delivery/announcements.js";
import { renderYouTubeMessageTemplate, youtubeDestinationIds } from "./youtubeDeliveryPolicy.js";
import { buildYouTubeEmbed, packYouTubeDeliveries, type PreparedVideo } from "./youtubeDeliveryPlanner.js";

export interface DeliveryState {
  item: PreparedVideo;
  successful: boolean;
  succeededDestinations: number;
  undeliveredDestinationIds: string[];
  totalDestinations: number;
}

interface DeliveryResult {
  videos: number;
  batches: number;
  destinations: number;
}

export interface YouTubeDeliveryExecutorDeps {
  logger: LoggerFunction;
  resolveOutboundChannel(args: {
    client: NotificationDiscordClient;
    guild: GuildSettings;
    channelId: string | null | undefined;
    context: string;
    disableFn: (guildId: string, channelId: string, message: string) => Promise<object>;
  }): Promise<ResolveOutboundChannelResult>;
  disableNotificationsForChannelError(guildId: string, channelId: string, message: string): Promise<object>;
  removeRouteForChannelError(guildId: string, channelId: string, message: string): Promise<object>;
  batchDelayMs: number;
  now(): Date;
}

export function createYouTubeDeliveryExecutor(deps: YouTubeDeliveryExecutorDeps) {
  const { logger, resolveOutboundChannel, disableNotificationsForChannelError, removeRouteForChannelError, batchDelayMs, now } = deps;

  async function deliverPrepared(
    client: NotificationDiscordClient,
    guild: GuildSettings,
    items: PreparedVideo[],
    shouldAbort: () => boolean
  ): Promise<{ result: DeliveryResult; states: DeliveryState[] }> {
    const states: DeliveryState[] = items.map(item => ({ item, successful: false, succeededDestinations: 0, undeliveredDestinationIds: [], totalDestinations: 0 }));
    const stateByItem = new Map(items.map((item, index) => [item, states[index]]));
    const groups = new Map<string, PreparedVideo[]>();
    for (const item of items) {
      const destinationIds = youtubeDestinationIds(guild, item.channel.channelId);
      const state = stateByItem.get(item);
      if (state) {
        state.undeliveredDestinationIds = [...destinationIds];
        state.totalDestinations = destinationIds.length;
      }
      for (const destinationId of destinationIds) {
        const destinationItems = groups.get(destinationId) || [];
        destinationItems.push(item);
        groups.set(destinationId, destinationItems);
      }
    }
    function reached(item: PreparedVideo, destinationId: string): void {
      const state = stateByItem.get(item);
      if (!state) return;
      state.succeededDestinations += 1;
      state.undeliveredDestinationIds = state.undeliveredDestinationIds.filter(id => id !== destinationId);
    }

    let batches = 0;
    let destinations = 0;
    for (const [destinationId, destinationItems] of groups) {
      if (shouldAbort()) break;
      const isMainDestination = destinationId === guild.youtubeNotificationChannelId;
      const resolved = await resolveOutboundChannel({
        client,
        guild,
        channelId: destinationId,
        context: "CRON_YOUTUBE",
        disableFn: isMainDestination
          ? disableNotificationsForChannelError
          : removeRouteForChannelError
      });
      if (resolved.abort) continue;
      destinations++;
      const announcementOf = ({ channel, video }: PreparedVideo): string => announcedVideo(channel.channelId, video.videoId, destinationId);
      const queued = await resolved.channel.alreadyQueued(destinationItems.map(announcementOf));
      const chunks = packYouTubeDeliveries(destinationItems.filter(item => !queued.has(announcementOf(item))), guild.youtubeMessageTemplate);
      for (const item of destinationItems) if (queued.has(announcementOf(item))) reached(item, destinationId);
      for (let index = 0; index < chunks.length; index++) {
        if (shouldAbort()) break;
        const chunk = chunks[index];
        try {
          await resolved.channel.send(
            {
              content: chunk
                .map(item => renderYouTubeMessageTemplate(guild.youtubeMessageTemplate, item.channel, item.video))
                .join("\n\n"),
              embeds: chunk.map(buildYouTubeEmbed),
              allowedMentions: { parse: [] }
            },
            {
              availableAt: new Date(now().getTime() + index * batchDelayMs),
              announces: chunk.map(announcementOf)
            }
          );
          batches++;
          for (const item of chunk) reached(item, destinationId);
        } catch (error) {
          logger("WARN", "YOUTUBE", `Livrarea YouTube a esuat pentru guild ${guild._id} si canalul ${destinationId}`, error);
          break;
        }
      }
    }
    for (const state of states) {
      state.successful = state.totalDestinations > 0 && state.undeliveredDestinationIds.length === 0;
      if (!state.successful && state.succeededDestinations > 0) {
        logger(
          "WARN",
          "YOUTUBE",
          `Livrare YouTube partiala pentru guild ${guild._id} (${state.item.video.videoId}): ${state.succeededDestinations}/${state.totalDestinations} destinatii reusite; doar canalele ramase se reincearca la verificarea urmatoare`
        );
      }
    }
    return {
      result: {
        videos: states.filter(state => state.successful).length,
        batches,
        destinations
      },
      states
    };
  }

  return { deliverPrepared };
}
