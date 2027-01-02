import { dateNow, timeNow } from "../../shared/clock.js";
import { listOf } from "../../shared/unknownValues.js";
import { SIMULATED_IDS, type SimulatedGuild } from "./simulatedGuild.js";

type Payload = Record<string, unknown>;

export interface StoredMessage extends Payload {
  id: string;
  channel_id: string;
}

export interface SimulatedMessages {
  connect: (deliver: (type: string, data: Payload) => void) => void;
  post: (authorId: string, channelId: string, content: string) => string;
  keep: (message: StoredMessage) => void;
  in: (channelId: string, limit: number, before: string | null) => readonly StoredMessage[];
  remove: (channelId: string, ids: readonly unknown[]) => void;
  has: (id: string) => boolean;
}

const DISCORD_EPOCH_MS = 1_420_070_400_000;

export function createSimulatedMessages(guild: SimulatedGuild): SimulatedMessages {
  const stored: StoredMessage[] = [];
  let deliver: (type: string, data: Payload) => void = () => undefined;
  let sequence = 0n;

  return {
    connect(next) { deliver = next; },
    post(authorId, channelId, content) {
      const member = guild.members.find(candidate => candidate.user.id === authorId);
      sequence = (sequence + 1n) % 4_000_000n;
      const message = {
        id: String((BigInt(timeNow() - DISCORD_EPOCH_MS) << 22n) + sequence), channel_id: channelId, guild_id: SIMULATED_IDS.guild,
        author: member?.user, member: { ...member, roles: listOf(member?.roles) }, content, timestamp: dateNow().toISOString(), edited_timestamp: null,
        tts: false, mention_everyone: false, mentions: [], mention_roles: [], attachments: [], embeds: [], components: [], pinned: false, type: 0, flags: 0
      };
      stored.unshift(message);
      deliver("MESSAGE_CREATE", structuredClone(message));
      return message.id;
    },
    keep(message) { stored.unshift(message); },
    in: (channelId, limit, before) => stored
      .filter(message => message.channel_id === channelId && (before === null || BigInt(message.id) < BigInt(before))).slice(0, limit),
    remove(channelId, ids) {
      for (const message of stored.filter(candidate => candidate.channel_id === channelId && ids.includes(candidate.id))) stored.splice(stored.indexOf(message), 1);
    },
    has: id => stored.some(message => message.id === id && guild.channels.some(channel => channel.id === message.channel_id))
  };
}
