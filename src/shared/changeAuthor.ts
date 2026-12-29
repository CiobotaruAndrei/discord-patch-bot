import { readAuditEntries, type AuditEntry } from "./auditLogReading.js";
import { fieldAt, identifier } from "./discordGuildReading.js";
import { errorCode } from "./errors.js";
import { waitFor } from "./wait.js";

const AUTHOR_WINDOW_MS = 60_000;
export const AUTHOR_RETRY_DELAYS_MS: readonly number[] = [0, 1_000, 2_000, 4_000];
const SIMULTANEOUS_MS = 2_000;
const MISSING_ACCESS_CODES: ReadonlySet<number> = new Set([50001, 50013]);

export interface ChangeAuthor extends AuditEntry {
  executorId: string;
}

interface ChangeAuthorSearch {
  guild: unknown;
  types: readonly number[];
  eventTime: number;
  concerns(entry: AuditEntry): boolean;
  wait?: (milliseconds: number) => Promise<void>;
  isAlreadyKnown?: () => boolean;
  reportFailure?: (error: unknown) => void;
}

export function madeWithinWindow(entry: AuditEntry, eventTime: number): boolean {
  return Math.abs(eventTime - entry.createdTimestamp) <= AUTHOR_WINDOW_MS;
}

function onlyAuthor(authors: readonly ChangeAuthor[], eventTime: number, selfBotId: string | null): ChangeAuthor | null {
  const distance = (author: ChangeAuthor): number => Math.abs(eventTime - author.createdTimestamp);
  const [closest] = [...authors].sort((left, right) => distance(left) - distance(right));
  if (!closest) return null;
  const rival = authors.some(author => author.executorId !== closest.executorId
    && Math.abs(author.createdTimestamp - closest.createdTimestamp) <= SIMULTANEOUS_MS
    && !(author.executorId === selfBotId && author.createdTimestamp <= closest.createdTimestamp));
  return rival ? null : closest;
}

export async function findChangeAuthor(search: ChangeAuthorSearch): Promise<ChangeAuthor | null> {
  const { guild, types, eventTime, concerns, wait = waitFor } = search;
  const selfBotId = identifier(fieldAt(guild, "members", "me", "id"));
  for (const delay of AUTHOR_RETRY_DELAYS_MS) {
    if (delay > 0) await wait(delay);
    if (search.isAlreadyKnown?.()) return null;
    try {
      const entries = await readAuditEntries(guild, types, eventTime, entry => madeWithinWindow(entry, eventTime) && concerns(entry));
      const authors = entries.flatMap(entry => entry.executorId === null ? [] : [{ ...entry, executorId: entry.executorId }]);
      if (authors.length > 0) return onlyAuthor(authors, eventTime, selfBotId);
    } catch (error: unknown) {
      search.reportFailure?.(error);
      if (MISSING_ACCESS_CODES.has(Number(errorCode(error)))) return null;
    }
  }
  return null;
}
