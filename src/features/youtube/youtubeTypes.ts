export interface YouTubeErrorEntry {
  channelId: string;
  channelName: string;
  message: string;
  at: Date | string;
}

export interface YouTubeVideo {
  videoId: string;
  channelId: string;
  channelName: string;
  title: string;
  link: string;
  publishedAt: string;
  thumbnail: string;
  isShort?: boolean;
}

export interface YouTubeVideoMetadata {
  durationSeconds: number | null;
  isShort: boolean;
  isLive: boolean;
  isPremiere: boolean;
}
