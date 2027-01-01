import type { SubscriptionInteractionDeps } from "../features/subscriptions/commands/subscriptionCommandContracts.js";
import type { GuildSettings } from "../features/guild-config/guildSettingsTypes.js";
import { createPlayerCountWatchCollection } from "./playerCountWatchTestKit.js";

export interface SubscriptionWrite {
  filter: Record<string, unknown>;
  update: Record<string, unknown>;
  options?: Record<string, unknown> | undefined;
}

export function subscriptionTestDeps(settings: GuildSettings | null, overrides: Partial<SubscriptionInteractionDeps> = {}) {
  const calls: SubscriptionWrite[] = [];
  const replies: string[] = [];
  const deps: SubscriptionInteractionDeps = {
    GuildModel: {
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) => {
        calls.push({ filter, update, options });
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    PlayerCountWatchModel: createPlayerCountWatchCollection(),
    logger: () => undefined,
    getGuildSettings: async () => settings,
    DEFAULT_CURRENCY: "EUR",
    getLatestForAllGames: async () => [],
    fetchDeals: async () => [],
    dealHash: () => "hash",
    seedSeenUpdates: async () => undefined,
    seedSeenDiscounts: async () => undefined,
    seedBaselineDlc: async () => [],
    fetchSteamCurrentPlayers: async () => ({ playerCount: 1, success: true }),
    DEALS_HISTORY_LIMIT: 10,
    OP_UPDATE_OPTS: {},
    setDealsCache: () => undefined,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { replies.push(typeof payload === "string" ? payload : JSON.stringify(payload)); return payload; },
    canSendEmbeds: () => true,
    listMissingChannelPerms: () => [],
    missingChannelPermsMessage: () => "lipsesc permisiuni",
    makeActivationId: () => "activare",
    formatUserError: (_err, fallback) => fallback,
    ...overrides
  };
  return { deps, calls, replies };
}
