import type { LoggerFunction } from "../../types.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { YouTubeChannelSubscription, YouTubeFilters, YouTubeVideo, YouTubeVideoMetadata } from "./youtubeTypes.js";
import type {
  NotificationDiscordClient,
  ResolveOutboundChannelResult
} from "../notifications/outboundChannel.js";
import type { ReportRollbackFailure } from "../notifications/rollbackReporter.js";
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
import { createYouTubeRollbackPolicy } from "./youtubeRollbackPolicy.js";
import { buildYouTubeEmbed, packYouTubeDeliveries, sortedVideos, type PreparedVideo } from "./youtubeDeliveryPlanner.js";

interface YouTubeNotificationServiceDeps {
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
  claimVideo(guildId: string, channelId: string, videoId: string): Promise<boolean>;
  rollbackVideo(guildId: string, channelId: string, videoId: string): Promise<void>;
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
  sleepIfPositive(ms: number): Promise<void>;
  youtubeBatchDelayMs?: number;
  now?: () => Date;
  reportRollbackFailure?: ReportRollbackFailure;
}

export type { PreparedVideo } from "./youtubeDeliveryPlanner.js";

export function createYouTubeNotificationService(deps: YouTubeNotificationServiceDeps) {
  const {
    listActiveGuilds,
    logger,
    runConcurrent,
    fetchYouTubeFeed,
    fetchYouTubeVideoMetadata,
    videoPassesYouTubeFilters,
    claimVideo,
    rollbackVideo,
    recordChannelSuccess,
    recordChannelError,
    disableNotificationsForChannelError,
    removeRouteForChannelError,
    sleepIfPositive,
    resolveOutboundChannel,
    transientErrorMessage,
    GUILD_PROCESS_CONCURRENCY,
    FETCH_CONCURRENCY
  } = deps;
  const batchDelayMs = deps.youtubeBatchDelayMs ?? YOUTUBE_BATCH_DELAY_MS;
  const now = deps.now || (() => new Date());
  const reportRollbackFailure = deps.reportRollbackFailure;

  const feedLoader = createYouTubeFeedLoader({ runConcurrent, fetchYouTubeFeed, transientErrorMessage, fetchConcurrency: FETCH_CONCURRENCY });
  const metadataResolver = createYouTubeMetadataResolver({ fetchYouTubeVideoMetadata });
  const filterEngine = createYouTubeFilterEngine({ fetchYouTubeVideoMetadata, videoPassesYouTubeFilters });
  const deliveryExecutor = createYouTubeDeliveryExecutor({
    logger, resolveOutboundChannel, disableNotificationsForChannelError, removeRouteForChannelError, sleepIfPositive, batchDelayMs, now
  });
  const rollbackPolicy = createYouTubeRollbackPolicy({ rollbackVideo, logger, reportRollbackFailure });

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
      await recordChannelError(guildId, channel, result?.error || "Feed YouTube indisponibil.");
      return;
    }
    const ordered = sortedVideos(result.videos);
    await recordChannelSuccess(guildId, channel, ordered.at(-1)?.videoId || channel.lastVideoId || "");
    const hasDestination = youtubeDestinationIds(guild, channel.channelId).length > 0;
    for (const video of ordered) {
      if (shouldAbort()) return;
      const currentTime = now();
      if (isFutureYouTubeVideo(video, currentTime)) {
        continue;
      }
      const recent = isRecentYouTubeVideo(video, currentTime);
      if (!recent) {
        await claimVideo(guildId, channel.channelId, video.videoId);
        continue;
      }
      if (!guild.youtubeNotificationsEnabled) {
        if (guild.youtubeHasActivated) await claimVideo(guildId, channel.channelId, video.videoId);
        continue;
      }
      if (!hasDestination) continue;
      if (!(await claimVideo(guildId, channel.channelId, video.videoId))) continue;
      try {
        const outcome = await prepareVideo(guild, channel, video, resolveMetadata);
        if (outcome.kind === "awaiting-premiere") await rollbackPolicy.rollbackClaimedVideo(guildId, channel.channelId, video.videoId);
        if (outcome.kind !== "ready") continue;
        prepared.push(outcome.item);
      } catch (error) {
        await rollbackPolicy.rollbackClaimedVideo(guildId, channel.channelId, video.videoId);
        await recordChannelError(guildId, channel, transientErrorMessage(error));
      }
    }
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
    if (!prepared.length) return;
    if (shouldAbort()) {
      await rollbackPolicy.rollbackClaimedItems(guildId, prepared);
      return;
    }
    const delivery = await deliverPrepared(client, guild, prepared, shouldAbort);
    const failed = delivery.states.filter(state => !state.successful && state.succeededDestinations === 0).map(state => state.item);
    await rollbackPolicy.rollbackClaimedItems(guildId, failed);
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
      guild => processGuild(client, guild, feeds, abort, resolveMetadata)
    );
    if (result.errors.length === guilds.length && guilds.length > 0) {
      throw new Error(
        `Verificarea YouTube a esuat pentru toate cele ${guilds.length} servere: ${transientErrorMessage(result.errors[0]?.error)}`
      );
    }
  }

  return { checkForYouTube, processGuild, loadFeeds };
}

export { buildYouTubeEmbed, packYouTubeDeliveries, sortedVideos };
