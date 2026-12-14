import { conditionOwner, planGuildWrite, conditionRoots } from "../../shared/guildSliceWritePlan.js";
import { runPlannedFindAndUpdates, runPlannedUpdates } from "../../shared/guildDomainSliceStore.js";

import type { GuildSliceModel, SliceDoc } from "../../shared/guildDomainSliceStore.js";
import type { SliceDomain } from "../../shared/guildSliceWritePlan.js";

export interface RoutedSlice extends SliceDomain {
  model: GuildSliceModel;
}

type LeanPromise = Promise<SliceDoc> & { lean(): Promise<SliceDoc> };

function withLean(document: Promise<SliceDoc>): LeanPromise {
  return Object.assign(document, { lean: () => document });
}

export function routeGuildSliceWrites<T extends GuildSliceModel>(guildModel: T, slices: readonly RoutedSlice[]): T {
  const models = new Map<string | null, GuildSliceModel>(slices.map(slice => [slice.domain, slice.model]));
  const modelOf = (domain: string | null): GuildSliceModel => models.get(domain) ?? guildModel;

  const routed: GuildSliceModel = {
    updateOne(filter, update, options) {
      const plan = planGuildWrite(slices, filter, update, options);
      return plan ? runPlannedUpdates(plan, modelOf) : guildModel.updateOne(filter, update, options);
    },
    findOneAndUpdate(filter, update, options) {
      const plan = planGuildWrite(slices, filter, update, options);
      return plan ? withLean(runPlannedFindAndUpdates(plan, modelOf)) : guildModel.findOneAndUpdate(filter, update, options);
    },
    findOne(filter) {
      const conditions = conditionRoots(filter ?? {});
      const owner = slices.find(slice => conditions.length > 0 && conditions.every(root => slice.fields.includes(root)));
      return (owner?.model ?? guildModel).findOne(filter);
    },
    async countDocuments(filter = {}) {
      const model = conditionOwner(slices, filter)?.model ?? guildModel;
      if (!model.countDocuments) throw new Error("Modelul care detine conditia nu poate numara documente");
      return model.countDocuments(filter);
    },
    async exists(filter = {}) {
      const model = conditionOwner(slices, filter)?.model ?? guildModel;
      if (!model.exists) throw new Error("Modelul care detine conditia nu poate verifica existenta");
      return model.exists(filter);
    }
  };

  return new Proxy(guildModel, {
    get(target, property) {
      return Reflect.get(Object.hasOwn(routed, property) ? routed : target, property);
    }
  });
}

