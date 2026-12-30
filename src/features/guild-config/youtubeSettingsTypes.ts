import type { LastErrorInfo } from "./notificationSettingsTypes.js";

export interface YouTubeChannelSubscription {
  channelId: string;
  channelName: string;
  channelUrl: string;
  subscribedAt: Date | string;
  announceAfter?: Date | string | null;
  lastCheckedAt?: Date | string | null;
  lastVideoId?: string;
  lastError?: LastErrorInfo;
}

export interface YouTubeFilters {
  excludeShorts?: boolean;
  excludeLives?: boolean;
  excludePremieres?: boolean;
  minDurationSeconds?: number;
}

export interface YouTubeChannelRoute {
  channelId: string;
  discordChannelIds: string[];
}
