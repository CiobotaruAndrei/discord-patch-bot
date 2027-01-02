import attachModelsModule from "./models.js";
import { guildSliceDefinitions } from "./guildSliceDefinitions.js";
import type { GuildSliceSource } from "./guildSettings.js";
import type { GuildSliceModel } from "../../shared/guildDomainSliceStore.js";
import type { DepartedGuildStore } from "../../features/guild-config/departedGuildCleanup.js";

interface GuildOwnedModel {
  schema: { path: (name: string) => unknown };
  distinct: (field: string) => PromiseLike<unknown[]>;
  deleteMany: (filter: Record<string, unknown>) => PromiseLike<unknown>;
}

interface GuildDocumentModel extends GuildOwnedModel {
  deleteOne: (filter: Record<string, unknown>) => PromiseLike<unknown>;
}

interface GuildDepartureModel {
  find: (filter: Record<string, never>) => { lean: () => PromiseLike<ReadonlyArray<{ _id?: unknown; leftAt?: unknown }>> };
  bulkWrite: (operations: Array<{ updateOne: { filter: { _id: string }; update: Record<string, unknown>; upsert: true } }>) => Promise<unknown>;
  deleteMany: (filter: Record<string, unknown>) => PromiseLike<unknown>;
}

type GuildDocumentModelName =
  | "GuildModel" | "GuildModerationModel" | "GuildSecurityModel" | "GuildYoutubeStateModel" | "GuildFutureReleaseModel";

type DepartedGuildModels = Readonly<Record<GuildDocumentModelName, GuildDocumentModel> & { GuildDepartureModel: GuildDepartureModel & GuildOwnedModel }>;

const SNOWFLAKE = /^\d{17,20}$/;

export function createDepartedGuildStore(models: DepartedGuildModels & Readonly<Record<string, GuildOwnedModel>>): DepartedGuildStore {
  const { GuildModel, GuildModerationModel, GuildSecurityModel, GuildYoutubeStateModel, GuildFutureReleaseModel, GuildDepartureModel } = models;
  const documents = [GuildModerationModel, GuildSecurityModel, GuildYoutubeStateModel, GuildFutureReleaseModel, GuildModel];
  const records = Object.values(models).filter(model => model.schema.path("guildId") !== undefined);

  return {
    async knownGuildIds() {
      const known = new Set<string>();
      for (const [model, field] of [...documents.map(model => [model, "_id"] as const), ...records.map(model => [model, "guildId"] as const)]) {
        for (const id of await model.distinct(field)) if (typeof id === "string" && SNOWFLAKE.test(id)) known.add(id);
      }
      return known;
    },
    async departures() {
      const entries = await GuildDepartureModel.find({}).lean();
      return new Map(entries.flatMap(entry => typeof entry._id === "string" && entry.leftAt instanceof Date ? [[entry._id, entry.leftAt] as const] : []));
    },
    async markDeparted(guildIds, leftAt) {
      if (!guildIds.length) return;
      await GuildDepartureModel.bulkWrite(guildIds.map(id => ({ updateOne: { filter: { _id: id }, update: { $setOnInsert: { leftAt } }, upsert: true } })));
    },
    async forgetDepartures(guildIds) {
      if (guildIds.length) await GuildDepartureModel.deleteMany({ _id: { $in: guildIds } });
    },
    async eraseGuild(guildId) {
      for (const model of records) await model.deleteMany({ guildId });
      for (const model of documents) await model.deleteOne({ _id: guildId });
      await GuildDepartureModel.deleteMany({ _id: guildId });
    }
  };
}

export const mongoModelsWithDepartedGuilds = {
  buildFrom(context: Parameters<typeof attachModelsModule.buildGroupsFrom>[0]) {
    const { infrastructure, collections } = attachModelsModule.buildGroupsFrom(context);
    return {
      ...infrastructure,
      collections,
      GuildModel: collections.GuildModel,
      guildSlices: guildSliceDefinitions<GuildSliceModel & GuildSliceSource["model"]>(collections),
      departedGuildStore: createDepartedGuildStore({ ...infrastructure, ...collections })
    };
  }
};
