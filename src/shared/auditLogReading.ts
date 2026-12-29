import { AuditLogEvent } from "discord.js";

import { identifier, identifierAt } from "./discordGuildReading.js";
import { asyncMethodOf, recordsInCollection } from "./objectMethods.js";
import { numberOrNull, recordOf, recordsIn, textOrNull } from "./unknownValues.js";

const AUDIT_LOG_PAGE_SIZE = 100;
const DELIVERED_ENTRY_LIMIT = 200;
const DELIVERED_BEFORE_EVENT_MS = 2_000;
const DELIVERY_WAIT_MS = 1_000;
const UNREPEATABLE_TYPES: ReadonlySet<number> = new Set([
  AuditLogEvent.ChannelCreate,
  AuditLogEvent.ChannelDelete,
  AuditLogEvent.RoleCreate,
  AuditLogEvent.RoleDelete,
  AuditLogEvent.MemberBanAdd,
  AuditLogEvent.MemberKick
]);

export interface AuditEntry {
  id: string | null;
  type: number | null;
  executorId: string | null;
  executorName: string | null;
  executorIsBot: boolean | null;
  targetId: string | null;
  webhookChannelId: string | null;
  createdTimestamp: number;
  reason: string | null;
  changes: ReadonlyArray<Record<string, unknown>> | null;
}

export function mayHaveChanged(entry: AuditEntry, field: string | undefined): boolean {
  if (!field || !entry.changes) return true;
  return entry.changes.some(change => change.key === field);
}

interface DeliveredEntries {
  entries: Array<{ entry: AuditEntry; receivedAt: number }>;
  waiting: Set<() => void>;
}

const deliveredByGuild = new WeakMap<object, DeliveredEntries>();

function auditEntryOf(raw: Record<string, unknown>, type: number | null): AuditEntry {
  const executor = recordOf(raw.executor);
  const executorKnown = identifier(executor.id) !== null;
  return {
    id: identifier(raw.id) ?? (typeof raw.id === "number" ? String(raw.id) : null),
    type: numberOrNull(raw.action) ?? type,
    executorId: identifier(executor.id) ?? identifier(raw.executorId),
    executorName: textOrNull(executor.tag) ?? textOrNull(executor.username),
    executorIsBot: executorKnown ? executor.bot === true : null,
    targetId: identifierAt(raw.target, "id") ?? identifier(raw.targetId),
    webhookChannelId: identifierAt(raw.target, "channelId"),
    createdTimestamp: numberOrNull(raw.createdTimestamp) ?? 0,
    reason: textOrNull(raw.reason),
    changes: Array.isArray(raw.changes) ? recordsIn(raw.changes) : null
  };
}

export function deliverAuditEntry(guild: unknown, raw: unknown, receivedAt = Date.now()): void {
  if (typeof guild !== "object" || guild === null) return;
  const delivered = deliveredByGuild.get(guild) ?? { entries: [], waiting: new Set() };
  deliveredByGuild.set(guild, delivered);
  delivered.entries.unshift({ entry: auditEntryOf(recordOf(raw), null), receivedAt });
  delivered.entries.length = Math.min(delivered.entries.length, DELIVERED_ENTRY_LIMIT);
  for (const wake of [...delivered.waiting]) wake();
}

function nextDelivery(delivered: DeliveredEntries, timeoutMs: number): Promise<void> {
  return new Promise(resolve => {
    const finish = (): void => {
      clearTimeout(timer);
      delivered.waiting.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    delivered.waiting.add(finish);
  });
}

async function deliveredMatches(guild: unknown, types: readonly number[], eventTime: number, isExpected: (entry: AuditEntry) => boolean): Promise<AuditEntry[]> {
  const delivered = typeof guild === "object" && guild !== null ? deliveredByGuild.get(guild) : undefined;
  if (!delivered) return [];
  const deadline = Math.min(eventTime, Date.now()) + DELIVERY_WAIT_MS;
  for (;;) {
    const candidates = delivered.entries.filter(({ entry, receivedAt }) =>
      receivedAt >= eventTime - DELIVERED_BEFORE_EVENT_MS && isExpected(entry));
    const certain = candidates.filter(({ entry, receivedAt }) =>
      receivedAt >= eventTime || (types.length > 0 && entry.type !== null && UNREPEATABLE_TYPES.has(entry.type)));
    const remaining = deadline - Date.now();
    if (candidates.length > 0 || remaining <= 0) return certain.map(({ entry }) => entry);
    await nextDelivery(delivered, remaining);
  }
}

async function fetchedEntries(guild: unknown, types: readonly number[]): Promise<AuditEntry[]> {
  const fetchAuditLogs = asyncMethodOf(guild, "fetchAuditLogs");
  if (!fetchAuditLogs) return [];
  const requests: Array<number | null> = types.length > 0 ? [...types] : [null];
  const pages = await Promise.allSettled(requests.map(async type => {
    const payload = await fetchAuditLogs(type === null ? { limit: AUDIT_LOG_PAGE_SIZE } : { type, limit: AUDIT_LOG_PAGE_SIZE });
    return recordsInCollection(recordOf(payload).entries).map(raw => auditEntryOf(raw, type));
  }));
  const [failure] = pages.filter(page => page.status === "rejected");
  if (failure && pages.every(page => page.status === "rejected")) throw failure.reason;
  return pages.flatMap(page => page.status === "fulfilled" ? page.value : []);
}

export async function readAuditEntries(
  guild: unknown,
  types: readonly number[],
  eventTime: number,
  isExpected: (entry: AuditEntry) => boolean
): Promise<AuditEntry[]> {
  const ofType = (entry: AuditEntry): boolean =>
    (types.length === 0 || (entry.type !== null && types.includes(entry.type))) && isExpected(entry);
  const delivered = await deliveredMatches(guild, types, eventTime, ofType);
  return delivered.length > 0 ? delivered : (await fetchedEntries(guild, types)).filter(ofType);
}
