
import { createYouTubeNotificationService } from "../features/youtube/youtubeNotificationService.js";
export { createYouTubeNotificationService } from "../features/youtube/youtubeNotificationService.js";
export type ServiceDeps = Parameters<typeof createYouTubeNotificationService>[0];
export const noPendingDeliveries: ServiceDeps["pendingDeliveries"] = {
  load: async () => new Map(),
  take: async () => false,
  save: async () => undefined
};

export const channel = {
  channelId: "UC1234567890123456789012",
  channelName: "Canal Test",
  channelUrl: "https://www.youtube.com/channel/UC1234567890123456789012",
  subscribedAt: new Date()
};

export const video = {
  videoId: "abcdefghijk",
  channelId: channel.channelId,
  channelName: channel.channelName,
  title: "Videoclip nou",
  link: "https://www.youtube.com/watch?v=abcdefghijk",
  publishedAt: "2026-06-24T06:00:00.000Z",
  thumbnail: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"
};

export function sequentialRunConcurrent<T>(
  items: T[],
  _concurrency: number,
  fn: (item: T) => Promise<unknown>
): Promise<{ processed: number; errors: Array<{ error: unknown }> }> {
  return (async () => {
    const errors: Array<{ error: unknown }> = [];
    let processed = 0;
    for (const item of items) {
      try {
        await fn(item);
        processed++;
      } catch (error) {
        errors.push({ error });
      }
    }
    return { processed, errors };
  })();
}
