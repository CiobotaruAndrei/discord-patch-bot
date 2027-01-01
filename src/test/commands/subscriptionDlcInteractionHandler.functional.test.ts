import { createPlayerCountWatchCollection } from "../playerCountWatchTestKit.js";
import test from "node:test";
import assert from "node:assert/strict";
import { recordOf } from "../../shared/unknownValues.js";

import installSubscription from "../../features/subscriptions/commands/subscriptionNotificationHandlers.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

type MongoCall = {
  filter: Record<string, unknown>;
  update: Record<string, unknown>;
  options?: Record<string, unknown> | undefined;
};

function makeInteraction(commandName: "start" | "stop", subcommand: string) {
  return {
    commandName,
    guild: { id: "guild-1" },
    channel: { id: "channel-1" },
    client: { user: { id: "bot-1" } },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => subcommand,
      getString: () => "cs2"
    },
    reply: async (payload: unknown) => payload,
    followUp: async (payload: unknown) => payload
  };
}

function makeDeps(pendingDlcGames: readonly string[] = []) {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const watch = createPlayerCountWatchCollection();
  const handlers = installSubscription.createSubscriptionInteractionHandlers({
    GuildModel: {
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) => {
        calls.push({ filter, update, options });
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    PlayerCountWatchModel: watch,
    logger: () => undefined,
    getGuildSettings: async () => ({ _id: "guild-1", enabledGames: ["cs2", "portal"], playerCountGames: ["cs2", "portal"], playerCountChannelId: "channel-1" }),
    DEFAULT_CURRENCY: "USD",
    getLatestForAllGames: async () => [],
    fetchDeals: async () => [],
    dealHash: () => "deal-hash",
    seedSeenUpdates: async () => undefined,
    seedSeenDiscounts: async () => undefined,
    seedBaselineDlc: async () => pendingDlcGames,
    fetchSteamCurrentPlayers: async appId => ({ appId: String(appId), playerCount: 1000, success: true }),
    DEALS_HISTORY_LIMIT: 10,
    OP_UPDATE_OPTS: {},
    setDealsCache: () => undefined,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { replies.push(payload); return payload; },
    canSendEmbeds: () => true,
    listMissingChannelPerms: () => [],
    missingChannelPermsMessage: () => "lipsesc permisiuni",
    makeActivationId: () => "activation-dlc",
    formatUserError: (_err, fallback) => fallback
  });
  return { handlers, calls, replies, watch };
}

test("/start dlc activeaza modulul DLC prin ciclul de activare (activare + finalize cu activation-id) (audit, #12)", async () => {
  const { handlers, calls, replies } = makeDeps();

  await handlers.handleStartInteraction(makeInteraction("start", "dlc"), []);

  assert.equal(calls.length, 2, "activare + finalize, ca la updates/discounts");
  assert.deepEqual(itemAt(calls, 0).update.$set, {
    dlcSubscribed: true,
    dlcChannelId: "channel-1",
    dlcInitializing: true,
    dlcActivationId: "activation-dlc"
  });
  assert.deepEqual(itemAt(calls, 1).update.$set, { dlcInitializing: false });
  assert.equal(recordOf(itemAt(calls, 1).filter).dlcActivationId, "activation-dlc", "finalize conditionat de activation-id");
  assert.match(requiredText(replies[0]), /DLC/);
});

test("/start dlc porneste si numeste jocurile pentru care Steam nu a raspuns", async () => {
  const { handlers, replies } = makeDeps(["Portal"]);
  await handlers.handleStartInteraction(makeInteraction("start", "dlc"), []);
  assert.match(requiredText(replies[0]), /^OK: .*\nSteam nu a raspuns acum pentru: Portal\./);
});

test("/stop dlc opreste modulul si curata activarea", async () => {
  const { handlers, calls, replies } = makeDeps();

  await handlers.handleStopInteraction(makeInteraction("stop", "dlc"));

  assert.deepEqual(itemAt(calls, 0).update, {
    $set: { dlcSubscribed: false, dlcChannelId: null, dlcInitializing: false },
    $unset: { dlcActivationId: "" }
  });
  assert.match(requiredText(replies[0]), /DLC/);
});

test("/start player-count activeaza intregul watchlist si salveaza baseline-ul eligibil", async () => {
  const { handlers, calls, replies, watch } = makeDeps();

  await handlers.handleStartInteraction(makeInteraction("start", "player-count"), [
    { key: "cs2", name: "Counter-Strike 2", appId: "730" },
    { key: "portal", name: "Portal" }
  ]);

  assert.equal(recordOf(itemAt(calls, 0).update.$set).playerCountSubscribed, false);
  assert.equal(recordOf(itemAt(calls, 0).update.$set).playerCountInitializing, true);
  assert.equal(itemAt(calls, 1).filter.playerCountActivationId, "activation-dlc");
  assert.equal(recordOf(itemAt(calls, 1).update.$set).playerCountSubscribed, true);
  assert.deepEqual(watch.records().map(entry => [entry.guildId, entry.gameKey, entry.playerCount]), [["guild-1", "cs2", 1000]]);
  assert.match(requiredText(replies[0]), /watchlist/);
  assert.match(requiredText(replies[0]), /fara Steam appId: 1/);
});

test("/stop player-count opreste intregul watchlist si invalideaza activarea veche", async () => {
  const { handlers, calls, replies } = makeDeps();

  await handlers.handleStopInteraction(makeInteraction("stop", "player-count"));

  assert.deepEqual(itemAt(calls, 0).update, {
    $set: {
      playerCountSubscribed: false,
      playerCountChannelId: null,
      playerCountInitializing: false,
      playerCountGames: []
    },
    $unset: { playerCountActivationId: "" }
  });
  assert.match(requiredText(replies[0]), /intregul watchlist/);
});
