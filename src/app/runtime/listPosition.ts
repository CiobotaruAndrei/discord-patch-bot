import { ChannelType } from "discord.js";

import { fieldAt } from "../../shared/discordGuildReading.js";
import { asyncMethodOf, callMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { numberOrNull, recordOf } from "../../shared/unknownValues.js";

const VOICE_TYPES: ReadonlySet<unknown> = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);

function savedPositionOf(resource: unknown): number | null {
  const { rawPosition, position } = recordOf(resource);
  return numberOrNull(rawPosition) ?? numberOrNull(position);
}

function channelList(type: unknown): "category" | "voice" | "text" {
  if (type === ChannelType.GuildCategory) return "category";
  return VOICE_TYPES.has(type) ? "voice" : "text";
}

function placeAmong(siblings: readonly unknown[], saved: number, current: number | null): number {
  return siblings.filter(sibling => {
    const position = savedPositionOf(sibling);
    return position !== null && (position < saved || (position === saved && current !== null && current < saved));
  }).length;
}

export function rolePlace(guild: unknown, saved: number, roleId: string | null = null): number {
  const roles = recordsInCollection(fieldAt(guild, "roles", "cache"));
  const current = roles.find(role => role.id === roleId);
  return placeAmong(roles.filter(role => role !== current), saved, current ? savedPositionOf(current) : null);
}

export async function returnChannelToPlace(guild: unknown, channelId: string, saved: number | null, reason?: string): Promise<boolean> {
  const cache = fieldAt(guild, "channels", "cache");
  const channel = recordOf(callMethod(cache, "get", channelId));
  const current = savedPositionOf(channel);
  if (saved === null || current === saved) return true;
  const setPosition = asyncMethodOf(channel, "setPosition");
  if (!setPosition) return false;
  const list = channelList(channel.type);
  const siblings = recordsInCollection(cache).filter(candidate => candidate.id !== channelId && channelList(candidate.type) === list
    && (list === "category" || candidate.parentId === channel.parentId));
  return setPosition(placeAmong(siblings, saved, current), { reason }).then(() => true, () => false);
}
