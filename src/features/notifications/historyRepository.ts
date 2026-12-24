import crypto from "crypto";type MongoQueryOptions = Record<string, unknown>;

type WithMongoRetry = <T>(fn: () => Promise<T>, opts?: { label?: string; retries?: number }) => Promise<T>;
type Logger = (level: string, context: string, message: string, meta?: unknown) => void;

import { isNotificationKind } from "./notificationKinds.js";
import type { NotificationKind } from "./notificationKinds.js";
interface NotificationHistoryEntry {
  kind: NotificationKind;
  gameKey?: string;
  title?: string;
  link?: string;
  itemId?: string;
}

export interface NotificationHistoryDoc {
  guildId: string;
  kind: NotificationKind;
  gameKey: string;
  title: string;
  link: string;
  dedupeKey: string;
  sentAt: Date;
}
interface NotificationHistoryModelLike {
  insertMany(docs: unknown[], opts?: MongoQueryOptions): Promise<unknown>;
  bulkWrite(ops: unknown[], opts?: MongoQueryOptions): Promise<unknown>;
}

export interface HistoryRepositoryDeps {
  NotificationHistoryModel: NotificationHistoryModelLike;
  withMongoRetry: WithMongoRetry;
  logger: Logger;
}

export interface HistoryRepository {
  recordSent(guildId: string, entries: NotificationHistoryEntry[]): Promise<void>;
}

type HistoryEntryLike = { kind?: unknown; gameKey?: unknown; title?: unknown; link?: unknown; itemId?: unknown };

const HISTORY_DEDUPE_VERSION = "history:v1";

export function buildHistoryDedupeKey(kind: NotificationKind, gameKey: string, link: string, title: string, itemId: string): string {
  if (!itemId && !link && !title) return "";
  const digest = crypto.createHash("sha256").update(JSON.stringify([kind, gameKey, link, title, itemId])).digest("hex");
  return `${HISTORY_DEDUPE_VERSION}:${digest}`;
}

export function sanitizeHistoryDocs(guildId: string, entries: ReadonlyArray<HistoryEntryLike | null | undefined>, now: Date): NotificationHistoryDoc[] {
  const docs: NotificationHistoryDoc[] = [];
  for (const entry of entries || []) {
    if (!entry || !isNotificationKind(entry.kind)) continue;
    const gameKey = String(entry.gameKey || "").slice(0, 100);
    const title = String(entry.title || "").slice(0, 300);
    const link = String(entry.link || "").slice(0, 500);
    const itemId = String(entry.itemId || "").slice(0, 300);
    docs.push({
      guildId,
      kind: entry.kind,
      gameKey,
      title,
      link,
      dedupeKey: buildHistoryDedupeKey(entry.kind, gameKey, link, title, itemId),
      sentAt: now
    });
  }
  return docs;
}
export function createHistoryRepository(deps: HistoryRepositoryDeps): HistoryRepository {
  const { NotificationHistoryModel, withMongoRetry, logger } = deps;

  async function recordSent(guildId: string, entries: NotificationHistoryEntry[]): Promise<void> {
    const docs = sanitizeHistoryDocs(guildId, entries, new Date());
    if (docs.length === 0) return;
    const keyed = docs.filter(doc => doc.dedupeKey);
    const unkeyed = docs.filter(doc => !doc.dedupeKey);
    try {
      if (keyed.length > 0) {
        const ops = keyed.map(doc => ({
          updateOne: {
            filter: { guildId: doc.guildId, dedupeKey: doc.dedupeKey },
            update: { $setOnInsert: doc },
            upsert: true
          }
        }));
        await withMongoRetry(() => NotificationHistoryModel.bulkWrite(ops, { ordered: false }), { label: "history:record", retries: 1 });
      }
      if (unkeyed.length > 0) {
        await withMongoRetry(() => NotificationHistoryModel.insertMany(unkeyed, { ordered: false }), { label: "history:record-unkeyed", retries: 1 });
      }
    } catch (err) {
      logger("WARN", "HISTORY", "Nu am putut scrie istoricul notificarilor (best-effort, livrarea nu e afectata)", err);
    }
  }

  return { recordSent };
}
