import { numberOrNull, recordOf } from "./unknownValues.js";
import { callMethod, recordsInCollection } from "./objectMethods.js";

export const AUDIT_LOG_PAGE_SIZE = 100;

export interface AuditEntry {
  id: string | null;
  executorId: string | null;
  executorIsBot: boolean;
  targetId: string | null;
  createdTimestamp: number;
}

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

export function auditEntriesIn(payload: unknown): AuditEntry[] {
  return recordsInCollection(recordOf(payload).entries).map(entry => ({
    id: identifier(entry.id) ?? (typeof entry.id === "number" ? String(entry.id) : null),
    executorId: identifierAt(entry.executor, "id"),
    executorIsBot: recordOf(entry.executor).bot === true,
    targetId: identifierAt(entry.target, "id"),
    createdTimestamp: numberOrNull(entry.createdTimestamp) ?? 0
  }));
}
