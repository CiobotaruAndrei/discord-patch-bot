import type { FutureReleaseGuildDoc } from "./futureReleaseNotificationService.js";

type FutureReleaseStateDoc = Pick<
  FutureReleaseGuildDoc,
  "_id" | "futureReleaseChannelId" | "futureReleaseActivationId" | "futureReleaseInitializing" | "futureReleaseGames"
>;

interface LeanList<T> {
  lean(): PromiseLike<T[]>;
}

export interface FutureReleaseStateModel {
  find(filter: Record<string, unknown>): LeanList<FutureReleaseStateDoc>;
}

interface FutureReleaseGuildPreferencesModel {
  find(filter: Record<string, unknown>): LeanList<Pick<FutureReleaseGuildDoc, "_id" | "currency" | "language" | "outboxRecoveryVerify">>;
}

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
        language: guild?.language,
        outboxRecoveryVerify: guild?.outboxRecoveryVerify
      };
    });
  }

  return { listSubscribedGuilds };
}
