import type { YouTubeChannelSubscription } from "../../guild-config/youtubeSettingsTypes.js";
import type { YouTubeInteractionDeps } from "./youtubeCommandTypes.js";

const LINK_OR_HANDLE = /^@|youtube\.com\//i;

export function savedYouTubeChannel<Channel extends { channelId?: string; channelName?: string }>(channels: readonly Channel[] | undefined, input: string): Channel | undefined {
  const wanted = input.trim();
  return channels?.find(channel => channel.channelId === wanted)
    ?? channels?.find(channel => channel.channelName?.toLowerCase() === wanted.toLowerCase());
}

export async function followedYouTubeChannel(
  resolveYouTubeChannel: YouTubeInteractionDeps["resolveYouTubeChannel"],
  channels: readonly YouTubeChannelSubscription[] | undefined,
  input: string
): Promise<YouTubeChannelSubscription | undefined> {
  const wanted = input.trim();
  const saved = savedYouTubeChannel(channels, wanted);
  if (saved || !channels?.length || !LINK_OR_HANDLE.test(wanted)) return saved;
  const { channelId } = await resolveYouTubeChannel(wanted);
  return channels.find(channel => channel.channelId === channelId);
}
