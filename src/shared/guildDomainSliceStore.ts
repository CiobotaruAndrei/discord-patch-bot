import { callMethod, hasMethod } from "./objectMethods.js";
import { isRecord } from "./unknownValues.js";
import { combineWriteCounts } from "./persistenceOutcome.js";
import {
  conditionRoots,
  planGuildWrite,
  updateTouchesSlice
} from "./guildSliceWritePlan.js";

import type { PlannedSliceWrite, SliceUpdate } from "./guildSliceWritePlan.js";
import type { WriteCounts } from "./persistenceOutcome.js";

export { updateTouchesSlice } from "./guildSliceWritePlan.js";
export type { SliceUpdate } from "./guildSliceWritePlan.js";

export type SliceDoc = Record<string, unknown> | null;

export interface SliceUpdateModel {
  updateOne: (filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>) => PromiseLike<WriteCounts | null | undefined>;
}

export interface GuildSliceModel extends SliceUpdateModel {
  find?: (filter: Record<string, unknown>, projection?: Record<string, unknown>) => unknown;
  findOne: (filter: Record<string, unknown>) => unknown;
  findOneAndUpdate: (filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>) => unknown;
  updateMany?: (filter: Record<string, unknown>, update: SliceUpdate) => PromiseLike<WriteCounts | null | undefined>;
  countDocuments?: (filter: Record<string, unknown>) => PromiseLike<number>;
  exists?: (filter: Record<string, unknown>) => PromiseLike<unknown>;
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
    results.push(result);
  }
  return results.length === 1 ? results[0] ?? {} : combineWriteCounts(results);
}

export async function runPlannedFindAndUpdates(
  plan: readonly PlannedSliceWrite[],
  modelOf: (domain: string | null) => Pick<GuildSliceModel, "findOneAndUpdate">
): Promise<SliceDoc> {
  const documents: SliceDoc[] = [];
  for (const write of plan) {
    const model = modelOf(write.domain);
    documents.push(await resolveLean(model.findOneAndUpdate(write.filter, write.update, write.options)));
  }
  const found = documents.filter(document => document !== null);
  const [first] = found;
  if (!first) return null;
  return found.length === 1 ? first : Object.fromEntries([...found].reverse().flatMap(document => Object.entries(document)));
}

const DOMAIN = "slice";

export function createGuildDomainSliceStore(
  fields: readonly string[],
  guildModel: GuildSliceModel,
  dedicatedModel: GuildSliceModel
) {
  const slices = [{ domain: DOMAIN, fields }];
  const modelOf = (domain: string | null): GuildSliceModel => domain === DOMAIN ? dedicatedModel : guildModel;

  return {
    async find(filter: Record<string, unknown>, projection?: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
      const target = conditionRoots(filter).some(root => fields.includes(root)) ? dedicatedModel : guildModel;
      if (!target.find) return [];
      const raw: unknown = target.find(filter, projection);
      const resolved: unknown = hasMethod(raw, "lean") ? await callMethod(raw, "lean") : await raw;
      return Array.isArray(resolved) ? resolved.filter(isRecord) : [];
    },

    async findOne(filter: Record<string, unknown>): Promise<SliceDoc> {
      return resolveLean(dedicatedModel.findOne(filter));
    },

    async findOneAndUpdate(filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>): Promise<SliceDoc> {
      const plan = planGuildWrite(slices, filter, update, options);
      return plan ? runPlannedFindAndUpdates(plan, modelOf) : resolveLean(guildModel.findOneAndUpdate(filter, update, options));
    },

    async updateOne(filter: Record<string, unknown>, update: SliceUpdate, options?: Record<string, unknown>): Promise<WriteCounts | null | undefined> {
      const plan = planGuildWrite(slices, filter, update, options);
      return plan ? runPlannedUpdates(plan, modelOf) : guildModel.updateOne(filter, update, options);
    },

    async updateMany(filter: Record<string, unknown>, update: SliceUpdate): Promise<WriteCounts | null | undefined> {
      return (updateTouchesSlice(fields, update) ? dedicatedModel : guildModel).updateMany?.(filter, update);
    }
  };
}
