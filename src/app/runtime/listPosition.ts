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

export function placeForNewRole(guild: unknown, saved: number): number {
  return placeAmong(recordsInCollection(fieldAt(guild, "roles", "cache")), saved, null);
}

export async function returnRoleToPlace(guild: unknown, role: unknown, saved: number | null, reason?: string): Promise<boolean> {
  const current = savedPositionOf(role);
  if (saved === null || current === saved) return true;
  const setPosition = asyncMethodOf(role, "setPosition");
  if (!setPosition) return false;
  const { id } = recordOf(role);
  const others = recordsInCollection(fieldAt(guild, "roles", "cache")).filter(candidate => candidate.id !== id);
  return setPosition(placeAmong(others, saved, current), { reason }).then(() => true, () => false);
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
