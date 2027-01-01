import test from "node:test";
import assert from "node:assert/strict";

process.env.MONGO_URI ||= "mongodb://localhost:27017/discord-patch-bot-test";
process.env.DISCORD_TOKEN ||= "test_discord_token";
process.env.DISCORD_CLIENT_ID ||= "test_discord_client_id";
process.env.METRICS_PUBLIC ||= "true";

type UpdateCall = {
  filter: unknown;
  update: unknown;
  options?: unknown;
};

import installGameFilterHandlers from "../../features/guild-config/commands/gameFilterHandlers.js";
import { showingRefusal } from "../shownReplyText.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

const games = [
  { key: "cs2", name: "Counter-Strike 2" },
  { key: "fortnite", name: "Fortnite" }
];

function buildContext() {
  const calls: UpdateCall[] = [];
  const replies: unknown[] = [];
  const deps: Parameters<typeof installGameFilterHandlers.createGameFilterInteractionHandlers>[0] = {
    logger: () => undefined,
    GuildModel: {
      updateOne: async (filter: unknown, update: unknown, options?: unknown) => {
        calls.push({ filter, update, options });
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    safeEdit: async (_interaction: unknown, payload: unknown) => {
      replies.push(payload);
      return null;
    },
    getGuildSettings: async () => ({ _id: "guild-1", enabledGames: ["alt-joc"] }),
    safeDefer: async () => undefined
  };
  return { context: installGameFilterHandlers.createGameFilterInteractionHandlers(deps), calls, replies };
}

function makeInteraction(gameKey: string | null) {
  return {
    options: {
      getSubcommand: () => "add",
      getSubcommandGroup: () => "games",
      getString: (name: string) => name === "joc" ? gameKey : null
    }
  };
}

test("/set games add builds the expected Mongo update and confirmation", async () => {
  const { context, calls, replies } = buildContext();

  await context.handleSetGames(makeInteraction("cs2"), games, "add", "guild-1");

  assert.equal(calls.length, 1);
  assert.deepEqual(itemAt(calls, 0).filter, { _id: "guild-1" });
  assert.deepEqual(itemAt(calls, 0).update, { $addToSet: { enabledGames: "cs2" } });
  assert.deepEqual(itemAt(calls, 0).options, { upsert: true });
  assert.equal(replies[0], "OK: **Counter-Strike 2** adaugat in watchlist.");
});

test("/set games add rejects unknown game keys before writing", async () => {
  const { context, calls, replies } = buildContext();

  await showingRefusal(context.handleSetGames(makeInteraction("unknown"), games, "add", "guild-1"), text => replies.push(text));

  assert.equal(calls.length, 0);
  assert.match(requiredText(replies[0]), /Cheia `unknown` nu exista/);
});

test("/set games remove builds the expected pull update", async () => {
  const { context, calls, replies } = buildContext();

  await context.handleSetGames(makeInteraction("fortnite"), games, "remove", "guild-2");

  assert.equal(calls.length, 1);
  assert.deepEqual(itemAt(calls, 0).filter, { _id: "guild-2" });
  assert.deepEqual(itemAt(calls, 0).update, { $pull: { enabledGames: "fortnite" } });
  assert.equal(itemAt(calls, 0).options, undefined);
  assert.equal(replies[0], "OK: **Fortnite** scos din watchlist.");
});

test("/set add games (structura noua: verb-grup) ruteaza la add", async () => {
  const { context, calls, replies } = buildContext();
  const interaction = {
    commandName: "set",
    guild: { id: "guild-1" },
    options: {
      getSubcommandGroup: (_required: false) => "add",
      getSubcommand: () => "games",
      getString: (name: string) => name === "joc" ? "cs2" : null
    }
  };
  await context.handleSetGamesInteraction(interaction, games);
  assert.deepEqual(itemAt(calls, 0).update, { $addToSet: { enabledGames: "cs2" } }, "/set add games adauga jocul (verbul din grup, nu din subcomanda)");
  assert.equal(replies[0], "OK: **Counter-Strike 2** adaugat in watchlist.");
});

test("/set remove games (structura noua) ruteaza la remove", async () => {
  const { context, calls } = buildContext();
  const interaction = {
    commandName: "set",
    guild: { id: "guild-1" },
    options: {
      getSubcommandGroup: (_required: false) => "remove",
      getSubcommand: () => "games",
      getString: (name: string) => name === "joc" ? "cs2" : null
    }
  };
  await context.handleSetGamesInteraction(interaction, games);
  assert.deepEqual(itemAt(calls, 0).update, { $pull: { enabledGames: "cs2" } }, "/set remove games scoate jocul");
});

test("/set games reset (verbul ramane subcomanda) inca merge", async () => {
  const { context, calls } = buildContext();
  const interaction = {
    commandName: "set",
    guild: { id: "guild-1" },
    options: {
      getSubcommandGroup: (_required: false) => "games",
      getSubcommand: () => "reset",
      getString: () => null
    }
  };
  await context.handleSetGamesInteraction(interaction, games);
  assert.deepEqual(itemAt(calls, 0).update, { $set: { enabledGames: [] } }, "reset ramane sub grupul games");
});
