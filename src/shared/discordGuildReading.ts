import { numberOrNull, recordOf } from "./unknownValues.js";
import { callMethod } from "./objectMethods.js";

export function identifier(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

export function identifierAt(source: unknown, field: string): string | null {
  return identifier(recordOf(source)[field]);
}

export function fieldAt(source: unknown, ...path: readonly string[]): unknown {
  return path.reduce<unknown>((value, field) => recordOf(value)[field], source);
}

export function cachedGuild(client: unknown, guildId: string): unknown {
  return callMethod(fieldAt(client, "guilds", "cache"), "get", guildId) ?? null;
}

export function botHighestRolePosition(guild: unknown): number | null {
  return numberOrNull(fieldAt(guild, "members", "me", "roles", "highest", "position"));
}

export function everyoneRoleId(guild: unknown): string | null {
  return identifier(fieldAt(guild, "roles", "everyone", "id"));
}
