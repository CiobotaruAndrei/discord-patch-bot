import { idIfKnown } from "../../shared/knownIds.js";
import { ChannelType } from "discord.js";

import { botHighestRolePosition, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { asyncMethodOf, callMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { unlessTemporary } from "../../shared/errors.js";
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

function highestRolePlace(guild: unknown, others: readonly unknown[]): number {
  const highest = savedPositionOf(fieldAt(guild, "members", "me", "roles", "highest"));
  return highest === null ? others.length : others.filter(role => (savedPositionOf(role) ?? highest) < highest).length;
}

export function placeForNewRole(guild: unknown, saved: number): { place: number; reachable: boolean } {
  const others = recordsInCollection(fieldAt(guild, "roles", "cache"));
  const [wanted, highest] = [placeAmong(others, saved, null), highestRolePlace(guild, others)];
  return { place: Math.min(wanted, highest), reachable: wanted <= highest };
}

export async function returnRoleToPlace(guild: unknown, role: unknown, saved: number | null, reason?: string): Promise<boolean> {
  const current = savedPositionOf(role);
  if (saved === null || current === saved) return true;
  const setPosition = asyncMethodOf(role, "setPosition");
  if (!setPosition) return false;
  const { id } = recordOf(role);
  const others = recordsInCollection(fieldAt(guild, "roles", "cache")).filter(candidate => candidate.id !== id);
  return setPosition(Math.min(placeAmong(others, saved, current), highestRolePlace(guild, others)), { reason }).then(() => true, unlessTemporary(false));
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
  return setPosition(placeAmong(siblings, saved, current), { reason }).then(() => true, unlessTemporary(false));
}

interface PlacedItem {
  id: string;
  position: number;
}

function placedItems(items: readonly Record<string, unknown>[]): PlacedItem[] {
  return items.flatMap(item => {
    const [id, position] = [identifier(item.id), savedPositionOf(item)];
    return id && position !== null ? [{ id, position }] : [];
  }).sort((left, right) => left.position - right.position || (BigInt(left.id) < BigInt(right.id) ? -1 : 1));
}

function movesToOrder(live: readonly PlacedItem[], orderedIds: readonly string[]): PlacedItem[] {
  const present = new Set(live.map(item => item.id));
  const known = new Set(orderedIds.filter(id => present.has(id)));
  const wanted = [...known];
  let next = 0;
  const arranged = live.map(item => ({ item, id: known.has(item.id) ? wanted[next++] ?? item.id : item.id }));
  if (arranged.every(({ id, item }) => id === item.id)) return [];
  let last = Number.NEGATIVE_INFINITY;
  return arranged.map(({ id, item }) => {
    last = Math.max(last + 1, item.position);
    return { id, position: last };
  });
}

export async function returnToOrder(guild: unknown, kind: "channel" | "role", orderedIds: readonly string[], reason: string): Promise<boolean> {
  const manager = fieldAt(guild, kind === "role" ? "roles" : "channels");
  const setPositions = asyncMethodOf(manager, "setPositions");
  if (!setPositions) return false;
  await asyncMethodOf(manager, "fetch")?.().catch(unlessTemporary(null));
  const items = recordsInCollection(recordOf(manager).cache);
  if (kind === "role") {
    const ceiling = botHighestRolePosition(guild);
    const movable = placedItems(items).filter(role => role.position > 0 && (ceiling === null || role.position < ceiling));
    const moves = movesToOrder(movable, orderedIds);
    const belowBot = new Set(movable.map(role => role.id));
    const botPlace = orderedIds.indexOf(identifierAt(fieldAt(guild, "members", "me", "roles", "highest"), "id") ?? "");
    const allReachable = botPlace < 0 || !orderedIds.slice(botPlace + 1).some(id => belowBot.has(id));
    if (moves.length === 0) return allReachable;
    return setPositions(moves.map(({ id, position }) => ({ role: id, position })), reason).then(() => allReachable, unlessTemporary(false));
  }
  const lists = Map.groupBy(items.filter(channel => callMethod(channel, "isThread") !== true), channel =>
    `${channelList(channel.type)}:${channel.type === ChannelType.GuildCategory ? "categorii" : idIfKnown(channel.parentId) ?? "fara-categorie"}`);
  const moves = [...lists.values()].flatMap(list => movesToOrder(placedItems(list), orderedIds));
  return moves.length === 0 || setPositions(moves.map(({ id, position }) => ({ channel: id, position }))).then(() => true, unlessTemporary(false));
}
