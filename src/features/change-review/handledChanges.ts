import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { dateNow } from "../../shared/clock.js";
import { errorMessage } from "../../shared/errors.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createdDocument } from "../../shared/persistenceOutcome.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";

export const HANDLED_CHANGE_TTL_MS = 8 * 24 * 60 * 60 * 1000;
const MAX_REMEMBERED = 5_000;

export interface AuditEntryClaimModelLike {
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildAuditEntryClaims", Filter>) => { lean: () => Promise<ReadonlyArray<Record<string, unknown>>> };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"guildAuditEntryClaims", Filter>,
    update: CollectionUpdate<"guildAuditEntryClaims", Update>,
    options?: Record<string, unknown>
  ) => Promise<WriteCounts | null | undefined>;
}

export interface HandledChanges {
  claim: (guildId: string, entryId: string, now?: Date) => Promise<boolean>;
  settle: (guildId: string, entryIds: readonly string[], now?: Date) => Promise<void>;
  settled: (guildId: string, entryIds: readonly string[]) => Promise<ReadonlySet<string>>;
}

export interface ChangeTracker {
  found: (entryId: string | null) => void;
  settle: () => Promise<void>;
}

export function createHandledChanges(model: AuditEntryClaimModelLike, logger: LoggerFunction): HandledChanges {
  const settledHere = new Set<string>();
  const documentId = (guildId: string, entryId: string): string => `${guildId}:${entryId}`;
  const fresh = (guildId: string, entryId: string, now: Date) => ({
    _id: documentId(guildId, entryId), guildId, entryId, claimedAt: now, expiresAt: new Date(now.getTime() + HANDLED_CHANGE_TTL_MS)
  });

  return {
    async claim(guildId, entryId, now = dateNow()) {
      const document = fresh(guildId, entryId, now);
      return createdDocument(await model.updateOne({ _id: document._id }, { $setOnInsert: document }, { upsert: true }));
    },

    async settle(guildId, entryIds, now = dateNow()) {
      for (const entryId of entryIds) {
        const document = fresh(guildId, entryId, now);
        settledHere.add(document._id);
        for (const oldest of settledHere) {
          if (settledHere.size <= MAX_REMEMBERED) break;
          settledHere.delete(oldest);
        }
        await model.updateOne({ _id: document._id }, { $setOnInsert: document, $set: { settledAt: now } }, { upsert: true }).catch((error: unknown) => {
          logger("WARN", "CHANGE_REVIEW", "Schimbarea verificata nu a putut fi insemnata ca tratata", { guildId, entryId, error: errorMessage(error) });
        });
      }
    },

    async settled(guildId, entryIds) {
      const known = new Set(entryIds.filter(entryId => settledHere.has(documentId(guildId, entryId))));
      const unknown = entryIds.filter(entryId => !known.has(entryId));
      if (unknown.length === 0) return known;
      const documents = await model.find({ _id: { $in: unknown.map(entryId => documentId(guildId, entryId)) }, settledAt: { $ne: null } }).lean();
      for (const { entryId } of documents) if (typeof entryId === "string") known.add(entryId);
      return known;
    }
  };
}

export function trackChanges(handled: HandledChanges, guildId: string): ChangeTracker {
  const entryIds = new Set<string>();
  return {
    found(entryId) { if (entryId !== null) entryIds.add(entryId); },
    settle: () => handled.settle(guildId, [...entryIds])
  };
}
