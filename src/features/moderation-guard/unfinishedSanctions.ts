import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { dateNow } from "../../shared/clock.js";
import { textOf } from "../../shared/unknownValues.js";

export const SANCTION_RETRY_HOURS = 24;

export interface UnfinishedSanctionModelLike {
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildUnfinishedSanctions", Filter>) => { lean: () => Promise<ReadonlyArray<Record<string, unknown>>> };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"guildUnfinishedSanctions", Filter>, update: CollectionUpdate<"guildUnfinishedSanctions", Update>, options?: Record<string, unknown>) => Promise<unknown>;
  deleteMany: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildUnfinishedSanctions", Filter>) => Promise<unknown>;
}

export interface UnfinishedSanction {
  actorId: string;
  reason: string;
}

export type RememberUnfinishedSanction = (guildId: string, sanction: UnfinishedSanction) => Promise<void>;

export function createUnfinishedSanctions(model: UnfinishedSanctionModelLike) {
  return {
    async remember(guildId: string, { actorId, reason }: UnfinishedSanction, now = dateNow()): Promise<void> {
      const expiresAt = new Date(now.getTime() + SANCTION_RETRY_HOURS * 60 * 60_000);
      await model.updateOne({ _id: `${guildId}:${actorId}` }, { $set: { guildId, actorId, reason, expiresAt } }, { upsert: true });
    },
    async list(guildId: string, now = dateNow()): Promise<UnfinishedSanction[]> {
      const documents = await model.find({ guildId, expiresAt: { $gt: now } }).lean();
      return documents.map(document => ({ actorId: textOf(document.actorId), reason: textOf(document.reason) }));
    },
    async finish(guildId: string, actorId: string): Promise<void> {
      await model.deleteMany({ guildId, actorId });
    },
    async forget(guildId: string): Promise<void> {
      await model.deleteMany({ guildId });
    }
  };
}

export type UnfinishedSanctions = ReturnType<typeof createUnfinishedSanctions>;
