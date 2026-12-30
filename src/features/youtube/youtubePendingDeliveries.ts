import { updatedDocument, type WriteCounts } from "../../shared/persistenceOutcome.js";

interface PendingDeliveryDoc {
  channelId?: string;
  videoId?: string;
  pendingDestinationIds?: string[];
}

export interface PendingDeliveryModelLike {
  find(filter: Record<string, unknown>, projection?: Record<string, unknown>): { lean(): PromiseLike<PendingDeliveryDoc[]> };
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): PromiseLike<WriteCounts>;
}

export interface VideoKey {
  channelId: string;
  videoId: string;
}

export interface YouTubePendingDeliveries {
  load(guildId: string, videos: readonly VideoKey[]): Promise<Map<string, readonly string[]>>;
  take(guildId: string, video: VideoKey, destinationIds: readonly string[]): Promise<boolean>;
  save(guildId: string, video: VideoKey, destinationIds: readonly string[]): Promise<void>;
}

type WithMongoRetry = <T>(fn: () => Promise<T>, options?: { label?: string; retries?: number }) => Promise<T>;

export function pendingDeliveryKey(video: VideoKey): string {
  return `${video.channelId}:${video.videoId}`;
}

export function createYouTubePendingDeliveries(model: PendingDeliveryModelLike, withMongoRetry: WithMongoRetry): YouTubePendingDeliveries {
  async function save(guildId: string, video: VideoKey, destinationIds: readonly string[]): Promise<void> {
    await withMongoRetry(async () => model.updateOne(
      { guildId, channelId: video.channelId, videoId: video.videoId },
      { $set: { pendingDestinationIds: [...destinationIds] } }
    ), { label: "youtube:save-pending" });
  }

  return {
    async load(guildId, videos) {
      if (!videos.length) return new Map<string, readonly string[]>();
      const docs = await model.find(
        {
          guildId,
          channelId: { $in: Array.from(new Set(videos.map(video => video.channelId))) },
          videoId: { $in: Array.from(new Set(videos.map(video => video.videoId))) },
          "pendingDestinationIds.0": { $exists: true }
        },
        { channelId: 1, videoId: 1, pendingDestinationIds: 1 }
      ).lean();
      return new Map(docs.flatMap(doc => doc.channelId && doc.videoId && doc.pendingDestinationIds?.length
        ? [[pendingDeliveryKey({ channelId: doc.channelId, videoId: doc.videoId }), doc.pendingDestinationIds] as const]
        : []));
    },
    async take(guildId, video, destinationIds) {
      try {
        return updatedDocument(await model.updateOne(
          { guildId, channelId: video.channelId, videoId: video.videoId, pendingDestinationIds: [...destinationIds] },
          { $unset: { pendingDestinationIds: "" } }
        ));
      } catch (error: unknown) {
        await save(guildId, video, destinationIds);
        throw error;
      }
    },
    save
  };
}
