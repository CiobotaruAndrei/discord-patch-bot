import { dateNow } from "../../shared/clock.js";
import { recordOf } from "../../shared/unknownValues.js";

export interface ChangeReviewModelLike {
  findOne: (filter: Record<string, unknown>) => { lean: () => Promise<unknown> };
  updateOne: (filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown>;
  deleteOne: (filter: Record<string, unknown>) => Promise<unknown>;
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
