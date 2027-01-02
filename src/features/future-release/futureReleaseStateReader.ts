import type { CollectionFilter } from "../../shared/collectionQueries.js";
import type { GuildFindModel } from "../guild-config/guildDocumentWrites.js";
import type { FutureReleaseGuildDoc } from "./futureReleaseNotificationService.js";

export type FutureReleaseStateDoc = Pick<
  FutureReleaseGuildDoc,
  "_id" | "futureReleaseChannelId" | "futureReleaseActivationId" | "futureReleaseInitializing" | "futureReleaseGames"
>;

interface LeanList<T> {
  lean: () => PromiseLike<T[]>;
}

export interface FutureReleaseStateModel {
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildFutureReleaseState", Filter>) => LeanList<FutureReleaseStateDoc>;
}

export type FutureReleaseGuildPreferences = Pick<FutureReleaseGuildDoc, "_id" | "currency" | "language">;
type FutureReleaseGuildPreferencesModel = GuildFindModel<FutureReleaseGuildPreferences>;

const ACTIVE_FILTER = {
  futureReleaseSubscribed: true,
  futureReleaseChannelId: { $ne: null },
  futureReleaseActivationId: { $type: "string" }
};

export function createFutureReleaseStateReader(
  stateModel: FutureReleaseStateModel,
  guildModel: FutureReleaseGuildPreferencesModel
) {
  async function listSubscribedGuilds(): Promise<FutureReleaseGuildDoc[]> {
    const states = await stateModel.find(ACTIVE_FILTER).lean();
    if (states.length === 0) return [];
    const guilds = await guildModel.find({ _id: { $in: states.map(state => state._id) } }).lean();
    const preferences = new Map(guilds.map((guild): [string, typeof guild] => [String(guild._id), guild]));
    return states.map(state => {
      const guild = preferences.get(String(state._id));
      return {
        _id: state._id,
        futureReleaseChannelId: state.futureReleaseChannelId,
        futureReleaseActivationId: state.futureReleaseActivationId,
        futureReleaseInitializing: state.futureReleaseInitializing,
        futureReleaseGames: state.futureReleaseGames,
        currency: guild?.currency,
        language: guild?.language
      };
    });
  }

  return { listSubscribedGuilds };
}
