import test from "node:test";
import { valueAt } from "../recordedValuePath.js";
import assert from "node:assert/strict";

import installGameFilterHandlers from "../../features/guild-config/commands/gameFilterHandlers.js";
import installStatusHandler from "../../features/bot-status/commands/statusInteractionHandler.js";
import { showingRefusal } from "../shownReplyText.js";
import { requiredText } from "../requiredValues.js";

function attachInteractions(deps: ReturnType<typeof makeContext>) {
  return {
    ...installGameFilterHandlers.createGameFilterInteractionHandlers(deps),
    ...installStatusHandler.createStatusInteractionHandler(deps)
  };
}

type Game = { key: string; name: string };

type HandlerDeps = Parameters<typeof installGameFilterHandlers.createGameFilterInteractionHandlers>[0] & Parameters<typeof installStatusHandler.createStatusInteractionHandler>[0];

function makeContext(replies: unknown[], mongoCalls: unknown[][], modifiedCount = 1): HandlerDeps {
  return {
    logger: () => undefined,
    GuildModel: {
      updateOne: async (...args: unknown[]) => {
        mongoCalls.push(args);
        return { matchedCount: 1, modifiedCount };
      }
    },
    getGuildSettings: async () => ({ _id: "guild-1", enabledGames: ["alt-joc"] }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => { replies.push(payload); return null; },
    enforceCooldown: async () => true,
    startCommandLog: () => () => undefined,
    findGameAndSuggestion: () => ({ game: null, suggestion: null }),
    handlePagination: async () => undefined,
    fetchGameStatus: async () => ({}),
    fetchGameStatusSummary: async () => { throw new Error("neasteptat"); }
  };
}

function makeSetGamesInteraction(sub: string, jocKey: string) {
  return {
    guild: { id: "guild-1" },
    options: {
      getSubcommandGroup: () => "games",
      getSubcommand: () => sub,
      getString: (name: string) => name === "joc" ? jocKey : null,
      getInteger: () => null,
      getRole: () => null
    },
    deferred: false,
    replied: false
  };
}

test("/set games remove accepts a stale key not in the current config", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = attachInteractions(makeContext(replies, mongoCalls,  1));

  const currentGames: Game[] = [{ key: "cs2", name: "Counter-Strike 2" }];
  await context.handleSetGames(
    makeSetGamesInteraction("remove", "old-removed-game"),
    currentGames,
    "remove",
    "guild-1"
  );

  assert.equal(mongoCalls.length, 1,
    "the $pull must run even when the key is not in the current config");
  assert.deepEqual(valueAt(mongoCalls, 0, 0), { _id: "guild-1" });
  assert.deepEqual(valueAt(mongoCalls, 0, 1, "$pull"), { enabledGames: "old-removed-game" });
  assert.match(requiredText(replies[0]),
    /scos din watchlist.*cheie nu mai exista in config/,
    "user should see a clear note that the key was stale-cleaned");
});

test("/set games remove reports 'nothing to remove' when key was not in enabledGames", async () => {

  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = attachInteractions(makeContext(replies, mongoCalls,  0));

  await context.handleSetGames(
    makeSetGamesInteraction("remove", "cs2"),
    [{ key: "cs2", name: "Counter-Strike 2" }],
    "remove",
    "guild-1"
  );

  assert.equal(mongoCalls.length, 1);
  assert.match(requiredText(replies[0]),
    /nu era in watchlist, nimic de scos/,
    "user should see a clear info message when nothing was actually removed");
});

test("/set games add still rejects keys not in the current config", async () => {

  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = attachInteractions(makeContext(replies, mongoCalls));

  await showingRefusal(context.handleSetGames(
    makeSetGamesInteraction("add", "no-such-game"),
    [{ key: "cs2", name: "Counter-Strike 2" }],
    "add",
    "guild-1"
  ), text => replies.push(text));

  assert.equal(mongoCalls.length, 0, "add must NOT write a stale key to Mongo");
  assert.match(requiredText(replies[0]),
    /Cheia `no-such-game` nu exista in config/,
    "add should still produce the strict 'not in config' error");
});

