import { booleanOrNull, numberOrNull, recordOf, recordsIn, textOf, textOrNull } from "../../shared/unknownValues.js";
import type { ProtectedOverwrite, ProtectedResourceSnapshot } from "./resourceState.js";

function decodeOverwrite(entry: Record<string, unknown>): ProtectedOverwrite[] {
  const id = textOf(entry.id);
  if (!id) return [];
  return [{ id, type: numberOrNull(entry.type) ?? 0, allow: textOf(entry.allow, "0"), deny: textOf(entry.deny, "0") }];
}

export function decodeResourceSnapshot(value: unknown): ProtectedResourceSnapshot {
  const stored = recordOf(value);
  return {
    name: textOf(stored.name),
    position: numberOrNull(stored.position),
    parentId: textOrNull(stored.parentId),
    topic: textOrNull(stored.topic),
    nsfw: booleanOrNull(stored.nsfw),
    rateLimitPerUser: numberOrNull(stored.rateLimitPerUser),
    bitrate: numberOrNull(stored.bitrate),
    userLimit: numberOrNull(stored.userLimit),
    channelType: numberOrNull(stored.channelType),
    permissions: textOrNull(stored.permissions),
    color: numberOrNull(stored.color),
    hoist: booleanOrNull(stored.hoist),
    mentionable: booleanOrNull(stored.mentionable),
    overwrites: recordsIn(stored.overwrites).flatMap(decodeOverwrite)
  };
}
