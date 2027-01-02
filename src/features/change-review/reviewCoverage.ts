import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { dateNow } from "../../shared/clock.js";
import { recordOf } from "../../shared/unknownValues.js";

export interface ChangeReviewModelLike {
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildChangeReviews", Filter>) => { lean: () => Promise<unknown> };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"guildChangeReviews", Filter>, update: CollectionUpdate<"guildChangeReviews", Update>, options?: Record<string, unknown>) => Promise<unknown>;
  deleteOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildChangeReviews", Filter>) => Promise<unknown>;
}

export interface CoveredPeriod {
  guardedSince: Date;
  reviewedUntil: Date;
}

export function createReviewCoverage(model: ChangeReviewModelLike) {
  return {
    async read(guildId: string): Promise<CoveredPeriod | null> {
      const { guardedSince, reviewedUntil } = recordOf(await model.findOne({ _id: guildId }).lean());
      return guardedSince instanceof Date && reviewedUntil instanceof Date ? { guardedSince, reviewedUntil } : null;
    },
    async begin(guildId: string, at = dateNow()): Promise<void> {
      await model.updateOne({ _id: guildId }, { $set: { guildId, guardedSince: at, reviewedUntil: at } }, { upsert: true });
    },
    async advance(guildId: string, until: Date): Promise<void> {
      await model.updateOne({ _id: guildId }, { $max: { reviewedUntil: until } });
    },
    async forget(guildId: string): Promise<void> {
      await model.deleteOne({ _id: guildId });
    }
  };
}

export type ReviewCoverage = ReturnType<typeof createReviewCoverage>;
