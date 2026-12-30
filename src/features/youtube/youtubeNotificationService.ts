import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { YouTubeChannelSubscription, YouTubeFilters } from "../guild-config/youtubeSettingsTypes.js";
import type { YouTubeVideo, YouTubeVideoMetadata } from "./youtubeTypes.js";
import type {
  NotificationDiscordClient,
  ResolveOutboundChannelResult
} from "../notification-delivery/outboundChannel.js";
import {
  YOUTUBE_BATCH_DELAY_MS,
  isFutureYouTubeVideo,
  isRecentYouTubeVideo,
  youtubeDestinationIds
} from "./youtubeDeliveryPolicy.js";
import { createYouTubeFeedLoader, type FeedResult } from "./youtubeFeedLoader.js";
import { createYouTubeMetadataResolver, type MetadataResolver } from "./youtubeMetadataResolver.js";
import { createYouTubeFilterEngine } from "./youtubeFilterEngine.js";
import { createYouTubeDeliveryExecutor } from "./youtubeDeliveryExecutor.js";
import { sortedVideos, type PreparedVideo } from "./youtubeDeliveryPlanner.js";
import { inLanguage, tr } from "../../shared/language/botLanguage.js";

export interface YouTubeNotificationServiceDeps {
  listActiveGuilds: () => Promise<GuildSettings[]>;
  logger: LoggerFunction;
  runConcurrent<T>(
    items: T[],
    concurrency: number,
    fn: (item: T) => Promise<unknown>
  ): Promise<{ processed: number; errors: Array<{ error: unknown }> }>;
  fetchYouTubeFeed(channel: { channelId: string; channelName: string }): Promise<YouTubeVideo[]>;
  fetchYouTubeVideoMetadata(video: YouTubeVideo): Promise<YouTubeVideoMetadata>;
  videoPassesYouTubeFilters(metadata: YouTubeVideoMetadata, filters?: YouTubeFilters | null): boolean;
  loadSeenVideoIds(guildId: string, channelId: string, videoIds: readonly string[]): Promise<ReadonlySet<string>>;
  seedSeenVideos(guildId: string, channelId: string, videos: readonly Pick<YouTubeVideo, "videoId">[]): Promise<void>;
  recordChannelSuccess(guildId: string, channel: YouTubeChannelSubscription, newestVideoId: string): Promise<void>;
  recordChannelError(guildId: string, channel: YouTubeChannelSubscription, message: string): Promise<void>;
  disableNotificationsForChannelError(guildId: string, channelId: string, message: string): Promise<object>;
  removeRouteForChannelError(guildId: string, channelId: string, message: string): Promise<object>;
  resolveOutboundChannel(args: {
    client: NotificationDiscordClient;
    guild: GuildSettings;
    channelId: string | null | undefined;
    context: string;
    disableFn: (guildId: string, channelId: string, message: string) => Promise<object>;
  }): Promise<ResolveOutboundChannelResult>;
  transientErrorMessage(error: unknown): string;
  GUILD_PROCESS_CONCURRENCY: number;
  FETCH_CONCURRENCY: number;
  youtubeBatchDelayMs?: number;
  now?: () => Date;
}
export function createYouTubeNotificationService(deps: YouTubeNotificationServiceDeps) {
  const {
    listActiveGuilds,
    logger,
    runConcurrent,
    fetchYouTubeFeed,
    fetchYouTubeVideoMetadata,
    videoPassesYouTubeFilters,
    loadSeenVideoIds,
    seedSeenVideos,
    recordChannelSuccess,
    recordChannelError,
    disableNotificationsForChannelError,
    removeRouteForChannelError,
    resolveOutboundChannel,
    transientErrorMessage,
    GUILD_PROCESS_CONCURRENCY,
    FETCH_CONCURRENCY
  } = deps;
  const batchDelayMs = deps.youtubeBatchDelayMs ?? YOUTUBE_BATCH_DELAY_MS;
  const now = deps.now || dateNow;

  const feedLoader = createYouTubeFeedLoader({ runConcurrent, fetchYouTubeFeed, transientErrorMessage, fetchConcurrency: FETCH_CONCURRENCY });
  const metadataResolver = createYouTubeMetadataResolver({ fetchYouTubeVideoMetadata });
  const filterEngine = createYouTubeFilterEngine({ fetchYouTubeVideoMetadata, videoPassesYouTubeFilters });
  const deliveryExecutor = createYouTubeDeliveryExecutor({
    logger, resolveOutboundChannel, disableNotificationsForChannelError, removeRouteForChannelError, batchDelayMs, now
  });

  const { loadFeeds } = feedLoader;
  const { createMetadataCache } = metadataResolver;
  const { prepareVideo } = filterEngine;
  const { deliverPrepared } = deliveryExecutor;

  function logChannelFailure(guildId: string, channel: YouTubeChannelSubscription, error: unknown): void {
    logger("WARN", "YOUTUBE", `Verificarea canalului ${channel.channelId} a esuat pentru guild ${guildId}; celelalte canale continua`, transientErrorMessage(error));
  }

  async function prepareChannelVideos(
    guild: GuildSettings,
    channel: YouTubeChannelSubscription,
    result: FeedResult | undefined,
    prepared: PreparedVideo[],
    shouldAbort: () => boolean,
    resolveMetadata: MetadataResolver
  ): Promise<void> {
    const guildId = String(guild._id);
    if (shouldAbort()) return;
    if (!result || result.error) {
      await recordChannelError(guildId, channel, result?.error || tr`Feed YouTube indisponibil.`);
      return;
    }
    const ordered = sortedVideos(result.videos);
    await recordChannelSuccess(guildId, channel, ordered.at(-1)?.videoId || channel.lastVideoId || "");
    const hasDestination = youtubeDestinationIds(guild, channel.channelId).length > 0;
    const seen = await loadSeenVideoIds(guildId, channel.channelId, ordered.map(video => video.videoId));
    const settled: YouTubeVideo[] = [];
    for (const video of ordered) {
      if (seen.has(video.videoId)) continue;
      if (shouldAbort()) break;
      const currentTime = now();
      if (isFutureYouTubeVideo(video, currentTime)) {
        continue;
      }
      const recent = isRecentYouTubeVideo(video, currentTime);
      if (!recent) {
        settled.push(video);
        continue;
      }
      if (!guild.youtubeNotificationsEnabled) {
        if (guild.youtubeHasActivated) settled.push(video);
        continue;
      }
      if (!hasDestination) continue;
      try {
        const outcome = await prepareVideo(guild, channel, video, resolveMetadata);
        if (outcome.kind === "ready") prepared.push(outcome.item);
        else if (outcome.kind !== "awaiting-premiere") settled.push(video);
      } catch (error) {
        await recordChannelError(guildId, channel, transientErrorMessage(error));
      }
    }
    await seedSeenVideos(guildId, channel.channelId, settled);
  }

  async function processGuild(
    client: NotificationDiscordClient,
    guild: GuildSettings,
    feeds: ReadonlyMap<string, FeedResult>,
    shouldAbort: () => boolean,
    resolveMetadata: MetadataResolver = fetchYouTubeVideoMetadata
  ): Promise<void> {
    const guildId = String(guild._id);
    const prepared: PreparedVideo[] = [];
    let firstFailure: { error: unknown } | null = null;
    for (const channel of guild.youtubeChannels || []) {
      try {
        await prepareChannelVideos(guild, channel, feeds.get(channel.channelId), prepared, shouldAbort, resolveMetadata);
      } catch (error: unknown) {
        firstFailure ??= { error };
        logChannelFailure(guildId, channel, error);
      }
    }
    if (firstFailure && !prepared.length) throw firstFailure.error;
    if (!prepared.length || shouldAbort()) return;
    const delivery = await deliverPrepared(client, guild, prepared, shouldAbort);
    for (const { item, successful } of delivery.states) {
      if (successful) await seedSeenVideos(guildId, item.channel.channelId, [item.video]);
    }
  }

  async function checkForYouTube(
    client: NotificationDiscordClient,
    shouldAbort: (() => boolean) | null = null
  ): Promise<void> {
    const abort = shouldAbort || (() => false);
    const guilds = await listActiveGuilds();
    if (!guilds.length || abort()) return;
    const feeds = await loadFeeds(guilds);
    const resolveMetadata = createMetadataCache();
    const result = await runConcurrent(
      guilds,
      Math.max(1, GUILD_PROCESS_CONCURRENCY),
      guild => inLanguage(guild.language, () => processGuild(client, guild, feeds, abort, resolveMetadata))
    );
    if (result.errors.length === guilds.length && guilds.length > 0) {
      throw new Error(
        `Verificarea YouTube a esuat pentru toate cele ${guilds.length} servere: ${transientErrorMessage(result.errors[0]?.error)}`
      );
    }
  }

  return { checkForYouTube, processGuild, loadFeeds };
}
