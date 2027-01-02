import { timeNow } from "./clock.js";
import { readAuditEntries, readAuditEntriesSince, type AuditEntry } from "./auditLogReading.js";
import { fieldAt, identifier } from "./discordGuildReading.js";
import { errorCode } from "./errors.js";
import { waitFor } from "./wait.js";
import { numberFrom } from "./plainValues.js";

const AUTHOR_WINDOW_MS = 60_000;
export const AUTHOR_RETRY_DELAYS_MS: readonly number[] = [0, 1_000, 2_000, 4_000];
const SIMULTANEOUS_MS = 2_000;
const MISSED_RETRY_DELAY_MS = 4_000;
const MISSING_ACCESS_CODES: ReadonlySet<number> = new Set([50001, 50013]);

export interface ChangeAuthor extends AuditEntry {
  executorId: string;
}

export interface FoundAuthor {
  executorId: string;
  entryId: string | null;
  madeAt: number;
  settled: boolean;
}

export interface MissedChangeSearch {
  since: number;
  settled: (entryIds: readonly string[]) => Promise<ReadonlySet<string>>;
}

export function foundAuthor(author: ChangeAuthor | null, settled = false): FoundAuthor | null {
  return author && { executorId: author.executorId, entryId: author.id, madeAt: author.createdTimestamp, settled };
}

export interface ChangeAuthorSearch {
  guild: unknown;
  types: readonly number[];
  eventTime: number;
  concerns: (entry: AuditEntry) => boolean;
  isExactChange?: ((entry: AuditEntry) => boolean) | undefined;
  wait?: ((milliseconds: number) => Promise<void>) | undefined;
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

function withExecutor(entries: readonly AuditEntry[]): ChangeAuthor[] {
  return entries.flatMap(entry => entry.executorId === null ? [] : [{ ...entry, executorId: entry.executorId }]);
}

export async function findMissedChangeAuthor(
  { guild, types, concerns, wait = waitFor }: Pick<ChangeAuthorSearch, "guild" | "types" | "concerns" | "wait">,
  missed: MissedChangeSearch
): Promise<FoundAuthor | null> {
  const selfBotId = identifier(fieldAt(guild, "members", "me", "id"));
  for (const delay of [0, MISSED_RETRY_DELAY_MS]) {
    if (delay > 0) await wait(delay);
    const entries = (await Promise.all(types.map(type => readAuditEntriesSince(guild, type, missed.since)))).flat();
    const authors = withExecutor(entries).filter(concerns);
    if (authors.length === 0) continue;
    const settled = await missed.settled(authors.flatMap(author => author.id ?? []));
    const unseen = authors.filter(author => author.id === null || !settled.has(author.id));
    return unseen.length > 0
      ? foundAuthor(onlyAuthor(unseen, timeNow(), selfBotId))
      : foundAuthor(onlyAuthor(authors, timeNow(), selfBotId), true);
  }
  return null;
}

export async function findChangeAuthor(search: ChangeAuthorSearch): Promise<ChangeAuthor | null> {
  const { guild, types, eventTime, concerns, wait = waitFor } = search;
  const selfBotId = identifier(fieldAt(guild, "members", "me", "id"));
  for (const delay of AUTHOR_RETRY_DELAYS_MS) {
    if (delay > 0) await wait(delay);
    if (search.isAlreadyKnown?.()) return null;
    try {
      const entries = await readAuditEntries(guild, types, eventTime, entry => madeWithinWindow(entry, eventTime) && concerns(entry));
      const authors = withExecutor(entries);
      const exact = authors.filter(author => search.isExactChange?.(author));
      if (authors.length > 0) return onlyAuthor(exact.length > 0 ? exact : authors, eventTime, selfBotId);
    } catch (error: unknown) {
      search.reportFailure?.(error);
      if (MISSING_ACCESS_CODES.has(numberFrom(errorCode(error)))) return null;
    }
  }
  return null;
}
