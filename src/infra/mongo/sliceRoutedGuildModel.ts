import { isRecord } from "../../shared/unknownValues.js";
import { conditionOwner, planGuildWrite, conditionRoots } from "../../shared/guildSliceWritePlan.js";
import { resolveLean, runPlannedFindAndUpdates, runPlannedUpdates } from "../../shared/guildDomainSliceStore.js";

import type { GuildSliceModel, SliceDoc, SliceUpdate } from "../../shared/guildDomainSliceStore.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { SliceDomain } from "../../shared/guildSliceWritePlan.js";

export interface RoutedSlice extends SliceDomain {
  model: GuildSliceModel;
}

export type LeanPromise = Promise<SliceDoc> & { lean(): Promise<SliceDoc> };

function withLean(document: Promise<SliceDoc>): LeanPromise {
  return Object.assign(document, { lean: () => document });
}

export interface RoutedGuildWrites {
  updateOne(filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>): Promise<WriteCounts>;
  findOneAndUpdate(filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>): LeanPromise;
  findOne(filter: Record<string, unknown>): LeanPromise;
  countDocuments(filter?: Record<string, unknown>): Promise<number>;
  exists(filter?: Record<string, unknown>): Promise<{ _id: unknown } | null>;
}

export function routeGuildSliceWrites<Reads extends object>(
  guildModel: GuildSliceModel,
  slices: readonly RoutedSlice[],
  unroutedReads: Reads
): RoutedGuildWrites & Reads {
  const models = new Map<string | null, GuildSliceModel>(slices.map(slice => [slice.domain, slice.model]));
  const modelOf = (domain: string | null): GuildSliceModel => models.get(domain) ?? guildModel;

  const writes: RoutedGuildWrites = {
    updateOne(filter, update, options) {
      const plan = planGuildWrite(slices, filter, update, options);
      return plan ? runPlannedUpdates(plan, modelOf) : Promise.resolve(guildModel.updateOne(filter, update, options)).then(result => result ?? {});
    },
    findOneAndUpdate(filter, update, options) {
      const plan = planGuildWrite(slices, filter, update, options);
      return withLean(plan ? runPlannedFindAndUpdates(plan, modelOf) : resolveLean(guildModel.findOneAndUpdate(filter, update, options)));
    },
    findOne(filter) {
      const conditions = conditionRoots(filter ?? {});
      const owner = slices.find(slice => conditions.length > 0 && conditions.every(root => slice.fields.includes(root)));
      return withLean(resolveLean((owner?.model ?? guildModel).findOne(filter)));
    },
    async countDocuments(filter = {}) {
      const model = conditionOwner(slices, filter)?.model ?? guildModel;
      if (!model.countDocuments) throw new Error("Modelul care detine conditia nu poate numara documente");
      return model.countDocuments(filter);
    },
    async exists(filter = {}) {
      const model = conditionOwner(slices, filter)?.model ?? guildModel;
      if (!model.exists) throw new Error("Modelul care detine conditia nu poate verifica existenta");
      const found = await model.exists(filter);
      return isRecord(found) ? { _id: found._id } : null;
    }
  };
  return { ...unroutedReads, ...writes };
}

