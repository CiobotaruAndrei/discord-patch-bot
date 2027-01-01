import { ApplicationCommandOptionType, ChannelType } from "discord.js";

const DEFAULT_TEXT_LENGTH = 200;
const WRITABLE_CHANNEL_TYPES = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.AnnouncementThread
];

interface LimitableOption {
  type: number;
  max_length?: number;
  channel_types?: readonly number[];
  choices?: readonly unknown[];
  options?: readonly LimitableOption[] | undefined;
}

export function limitCommandOptions<Node extends { options?: readonly LimitableOption[] | undefined }>(node: Node): Node {
  for (const option of node.options ?? []) {
    if (option.type === ApplicationCommandOptionType.String && !option.choices?.length) option.max_length ??= DEFAULT_TEXT_LENGTH;
    if (option.type === ApplicationCommandOptionType.Channel) option.channel_types ??= WRITABLE_CHANNEL_TYPES;
    limitCommandOptions(option);
  }
  return node;
}
