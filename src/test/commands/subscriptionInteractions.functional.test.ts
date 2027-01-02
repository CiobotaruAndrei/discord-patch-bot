import { createPlayerCountWatchCollection } from "../playerCountWatchTestKit.js";
import test from "node:test";
import { valueAt } from "../recordedValuePath.js";
import { textOf } from "../../shared/unknownValues.js";
import { routeThrough } from "../commandChainTestKit.js";
import assert from "node:assert/strict";
import { normalizedUpdate } from "../notificationServiceTestKit.js";
import type { DealInfo } from "../../sources/sourceTypes.js";

import subscriptionInteractionsModule from "../../features/subscriptions/commands/subscriptionNotificationHandlers.js";
import { showingRefusal } from "../shownReplyText.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";
const subscriptionInteractions = subscriptionInteractionsModule;

type MongoCall = unknown[];

function makeStartInteraction() {
  return {
    commandName: "start",
    guild: { id: "guild-1" },
    channel: { id: "channel-1" },
    client: { user: { id: "bot-1" } },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: { getSubcommand: () => "updates" },
    followUp: async () => undefined,
    reply: async () => undefined
  };
}

function makeBaseContext(operations: MongoCall[], replies: unknown[]) {
  return {
    seedBaselineDlc: async () => [],
    MessageFlags: { Ephemeral: 64 },
    GuildModel: {
      updateOne: async (...args: unknown[]) => {
        operations.push(args);
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    PlayerCountWatchModel: createPlayerCountWatchCollection(),
    logger: (_level: string, _context: string, ..._args: unknown[]) => undefined,
    getGuildSettings: async () => ({ _id: "guild-1", currency: "USD" }),
    DEFAULT_CURRENCY: "USD",
    getLatestForAllGames: async () => [{ game: { key: "cs2", name: "CS2" }, latest: normalizedUpdate({ id: "update-1" }), error: null }],
    fetchDeals: async () => [],
    dealHash: (deal: DealInfo) => requiredText(deal.id),
    seedSeenUpdates: async (guildId: string, entries: Array<{ gameKey: string; updateId: string }>) => { operations.push(["seedUpdates", guildId, entries]); },
    seedSeenDiscounts: async (guildId: string, hashes: string[]) => { operations.push(["seedDiscounts", guildId, hashes]); },
    DEALS_HISTORY_LIMIT: 50,
    OP_UPDATE_OPTS: {},
    setDealsCache: () => undefined,
    safeDefer: async (interaction: { deferred?: boolean }) => { interaction.deferred = true; },
    safeEdit: async (_interaction: unknown, payload: unknown) => { replies.push(payload); return payload; },
    canSendEmbeds: () => true,
    listMissingChannelPerms: () => null,
    fetchSteamCurrentPlayers: async () => ({ playerCount: 0, success: false }),
    missingChannelPermsMessage: () => "Missing permissions",
    makeActivationId: () => "activation-1",
    formatUserError: (_err: unknown, fallback: string) => fallback
  };
}

test("subscription interaction factory handles /start updates with explicit deps", async () => {
  const operations: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = subscriptionInteractions.createSubscriptionInteractionHandlers(makeBaseContext(operations, replies));

  await handlers.handleStartInteraction(makeStartInteraction(), [{ key: "cs2", name: "CS2" }]);

  assert.equal(replies.at(-1), "OK: Update-uri automate activate.");
  const firstFilter = itemAt(operations, 0)[0];
  const firstUpdate = itemAt(operations, 0)[1];
  assert.equal(valueAt(firstFilter, "_id"), "guild-1");
  assert.equal(valueAt(firstUpdate, "$set", "notificationChannelId"), "channel-1");
  const seedCall = operations.find(op => Array.isArray(op) && op[0] === "seedUpdates");
  assert.ok(seedCall, "baseline-ul de update-uri e seed-uit in colectia dedicata, nu pe documentul guild");
  assert.equal(seedCall[1], "guild-1");
  assert.deepEqual(seedCall[2], [{ gameKey: "cs2", updateId: "update-1" }]);
  const activation = operations.find(op => Array.isArray(op) && op[1] && valueAt(op[1], "$set", "updatesInitializing") === false);
  assert.ok(activation, "activarea seteaza doar updatesInitializing=false, fara payload seen pe guild");
});

test("subscription /start rejects unknown sub-commands instead of leaving the deferReply hanging", async () => {
  const operations: MongoCall[] = [];
  const replies: unknown[] = [];
  const logs: Array<[string, string, ...unknown[]]> = [];
  const context = makeBaseContext(operations, replies);
  const loggingContext = context as typeof context & { logger: (...args: [string, string, ...unknown[]]) => void };
  loggingContext.logger = (...args: [string, string, ...unknown[]]) => { logs.push(args); };
  const handlers = subscriptionInteractions.createSubscriptionInteractionHandlers(loggingContext);

  const interaction = makeStartInteraction();
  interaction.options.getSubcommand = () => "totally-unknown";

  await showingRefusal(handlers.handleStartInteraction(interaction, []), text => replies.push(text));

  assert.equal(operations.length, 0,
    "no DB write must happen for an unknown sub — defer-then-return left the spinner hanging");
  assert.equal(replies.length, 1, "must reply explicitly");
  assert.match(requiredText(replies[0]), /totally-unknown.*nu este recunoscuta/);
  assert.ok(logs.some(([level, context]) => level === "WARN" && context === "START_COMMAND"),
    "must emit a WARN log so operators see the rejected sub");
});

test("subscription /stop rejects unknown sub-commands instead of leaving the deferReply hanging", async () => {

  const operations: MongoCall[] = [];
  const replies: unknown[] = [];
  const logs: Array<[string, string, ...unknown[]]> = [];
  const context = makeBaseContext(operations, replies);
  const loggingContext = context as typeof context & { logger: (...args: [string, string, ...unknown[]]) => void };
  loggingContext.logger = (...args: [string, string, ...unknown[]]) => { logs.push(args); };
  const handlers = subscriptionInteractions.createSubscriptionInteractionHandlers(loggingContext);

  const interaction = makeStartInteraction();
  interaction.commandName = "stop";
  interaction.options.getSubcommand = () => "totally-unknown";

  await showingRefusal(handlers.handleStopInteraction(interaction), text => replies.push(text));

  assert.equal(operations.length, 0);
  assert.equal(replies.length, 1);
  assert.match(requiredText(replies[0]), /totally-unknown.*nu este recunoscuta/);
  assert.ok(logs.some(([level, context]) => level === "WARN" && context === "STOP_COMMAND"));
});

test("subscription installer intercepts start/stop and delegates other interactions", async () => {
  const operations: MongoCall[] = [];
  const replies: unknown[] = [];
  const delegated: string[] = [];
  const context = makeBaseContext(operations, replies);
  const runtime = {
    handleInteraction: routeThrough(subscriptionInteractions.buildCommandHandler(context), async interaction => {
      delegated.push(textOf(valueAt(interaction, "commandName")));
      return "delegated";
    })
  };
  await runtime.handleInteraction(makeStartInteraction(), [{ key: "cs2", name: "CS2" }]);
  const result = await runtime.handleInteraction({
    commandName: "latest",
    guild: { id: "guild-1" },
    isChatInputCommand: () => true,
    options: { getSubcommand: () => "" }
  }, []);

  assert.equal(replies.at(-1), "OK: Update-uri automate activate.");
  assert.deepEqual(delegated, ["latest"]);
  assert.equal(result, "delegated");
});

test("/start updates cu Steam cazut spune ca abonamentul de dinainte ramane activ", async () => {
  const replies: unknown[] = [];
  const handlers = subscriptionInteractions.createSubscriptionInteractionHandlers({
    ...makeBaseContext([], replies),
    getGuildSettings: async () => ({ _id: "guild-1", currency: "USD", subscribed: true, notificationChannelId: "canal-vechi" }),
    getLatestForAllGames: async () => { throw new Error("steam indisponibil"); }
  });
  await handlers.handleStartInteraction(makeStartInteraction(), [{ key: "cs2", name: "CS2" }]);
  assert.match(requiredText(replies.at(-1)), /Nu am activat update-urile/);
  assert.match(requiredText(replies.at(-1)), /ramane activ in <#canal-vechi>/);
});

test("/start player-count porneste chiar daca Steam nu raspunde pentru un joc", async () => {
  const replies: unknown[] = [];
  const context = makeBaseContext([], replies);
  const interaction = { ...makeStartInteraction(), options: { getSubcommand: () => "player-count" } };
  await subscriptionInteractions.createSubscriptionInteractionHandlers({
    ...context,
    fetchSteamCurrentPlayers: async appId => {
      if (String(appId) === "730") throw new Error("timeout");
      return { playerCount: 900, success: true };
    }
  }).handleStartInteraction(interaction, [{ key: "cs2", name: "CS2", appId: "730" }, { key: "dota2", name: "Dota 2", appId: "570" }]);
  assert.match(requiredText(replies.at(-1)), /OK: player-count pornit/);
  assert.deepEqual(context.PlayerCountWatchModel.records().map(entry => entry.gameKey), ["dota2"]);
});

test("/start reduceri nu porneste cu o linie de start fara ofertele Steam", async () => {
  const operations: MongoCall[] = [];
  const replies: unknown[] = [];
  const interaction = { ...makeStartInteraction(), options: { getSubcommand: () => "reduceri" } };
  await subscriptionInteractions.createSubscriptionInteractionHandlers({
    ...makeBaseContext(operations, replies),
    fetchDeals: async () => [{ id: "e1", title: "Gratis", store: "Epic Games" }]
  }).handleStartInteraction(interaction, []);
  assert.match(requiredText(replies.at(-1)), /Nu am activat reducerile/);
  assert.equal(operations.some(operation => operation[0] === "seedDiscounts"), false);
});
