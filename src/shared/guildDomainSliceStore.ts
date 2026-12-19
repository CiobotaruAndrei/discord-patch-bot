import { callMethod, hasMethod } from "./objectMethods.js";
import { isRecord } from "./unknownValues.js";
import { combineWriteCounts } from "./persistenceOutcome.js";
import {
  conditionRoots,
  guildIdOfFilter,
  planGuildWrite,
  updateTouchesSlice
} from "./guildSliceWritePlan.js";

import type { PlannedSliceWrite, SliceUpdate } from "./guildSliceWritePlan.js";
import type { WriteCounts } from "./persistenceOutcome.js";

export { updateTouchesSlice } from "./guildSliceWritePlan.js";
export type { SliceUpdate } from "./guildSliceWritePlan.js";

export type SliceDoc = Record<string, unknown> | null;

export interface SliceUpdateModel {
  updateOne(filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>): PromiseLike<WriteCounts | null | undefined>;
}

export interface GuildSliceModel extends SliceUpdateModel {
  find?(filter: Record<string, unknown>, projection?: Record<string, unknown>): unknown;
  findOne(filter: Record<string, unknown>): unknown;
  findOneAndUpdate(filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>): unknown;
  updateMany?(filter: Record<string, unknown>, update: SliceUpdate): PromiseLike<WriteCounts | null | undefined>;
  countDocuments?(filter: Record<string, unknown>): PromiseLike<number>;
  exists?(filter: Record<string, unknown>): PromiseLike<unknown>;
}

export async function resolveLean(value: unknown): Promise<SliceDoc> {
  const document: unknown = hasMethod(value, "lean") ? await callMethod(value, "lean") : await value;
  return isRecord(document) ? document : null;
}

export function sliceOf(fields: readonly string[], document: SliceDoc): Record<string, unknown> {
  const slice: Record<string, unknown> = {};
  if (!document) return slice;
  for (const field of fields) {
    if (document[field] !== undefined) slice[field] = document[field];
  }
  return slice;
}

export async function runPlannedUpdates<M extends SliceUpdateModel>(
  plan: readonly PlannedSliceWrite[],
  modelOf: (domain: string | null) => M
): Promise<WriteCounts> {
  const results: Array<WriteCounts | null | undefined> = [];
  for (const write of plan) {
    const result = await modelOf(write.domain).updateOne(write.filter, write.update, write.options);
    if (write.role === "primary") results.push(result);
  }
  return results.length === 1 ? results[0] ?? {} : combineWriteCounts(results);
}

export async function runPlannedFindAndUpdates(
  plan: readonly PlannedSliceWrite[],
  modelOf: (domain: string | null) => Pick<GuildSliceModel, "findOneAndUpdate" | "updateOne">
): Promise<SliceDoc> {
  const documents: SliceDoc[] = [];
  for (const write of plan) {
    const model = modelOf(write.domain);
    if (write.role === "mirror") await model.updateOne(write.filter, write.update, write.options);
    else documents.push(await resolveLean(model.findOneAndUpdate(write.filter, write.update, write.options)));
  }
  const found = documents.filter(document => document !== null);
  if (found.length === 0) return null;
  return found.length === 1 ? found[0] : Object.fromEntries([...found].reverse().flatMap(document => Object.entries(document)));
}

const DOMAIN = "slice";

export function createGuildDomainSliceStore(
  fields: readonly string[],
  legacyModel: GuildSliceModel,
  dedicatedModel: GuildSliceModel,
  onBackfill?: (guildId: string) => void
) {
  const slices = [{ domain: DOMAIN, fields }];
  const modelOf = (domain: string | null): GuildSliceModel => domain === DOMAIN ? dedicatedModel : legacyModel;

  return {
    async find(filter: Record<string, unknown>, projection?: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
      const target = conditionRoots(filter).some(root => fields.includes(root)) ? dedicatedModel : legacyModel;
      if (!target.find) return [];
      const raw: unknown = target.find(filter, projection);
      const resolved: unknown = hasMethod(raw, "lean") ? await callMethod(raw, "lean") : await raw;
      return Array.isArray(resolved) ? resolved.filter(isRecord) : [];
    },

    async findOne(filter: Record<string, unknown>): Promise<SliceDoc> {
      if (conditionRoots(filter).some(root => fields.includes(root))) return resolveLean(dedicatedModel.findOne(filter));
      const dedicated = await resolveLean(dedicatedModel.findOne(filter));
      if (dedicated && Object.keys(sliceOf(fields, dedicated)).length > 0) return dedicated;

      const legacy = await resolveLean(legacyModel.findOne(filter));
      const slice = sliceOf(fields, legacy);
      const guildId = guildIdOfFilter(filter);
      if (guildId && Object.keys(slice).length > 0) {
        await dedicatedModel.updateOne({ _id: guildId }, { $set: slice }, { upsert: true });
        onBackfill?.(guildId);
      }
      return legacy;
    },

    async findOneAndUpdate(filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>): Promise<SliceDoc> {
      const plan = planGuildWrite(slices, filter, update, options);
      return plan ? runPlannedFindAndUpdates(plan, modelOf) : resolveLean(legacyModel.findOneAndUpdate(filter, update, options));
    },

    async updateOne(filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>): Promise<WriteCounts | null | undefined> {
      const plan = planGuildWrite(slices, filter, update, options);
      return plan ? runPlannedUpdates(plan, modelOf) : legacyModel.updateOne(filter, update, options);
    },

    async updateMany(filter: Record<string, unknown>, update: SliceUpdate): Promise<WriteCounts | null | undefined> {
      const legacy = await legacyModel.updateMany?.(filter, update);
      if (!updateTouchesSlice(fields, update)) return legacy;
      return dedicatedModel.updateMany ? dedicatedModel.updateMany(filter, update) : legacy;
    }
  };
}
