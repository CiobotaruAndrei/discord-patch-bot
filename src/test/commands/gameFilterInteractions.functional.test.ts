import test from "node:test";
import { textOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import { routeThrough } from "../commandChainTestKit.js";
import assert from "node:assert/strict";


import gameFilterInteractionsModule from "../../features/guild-config/commands/gameFilterHandlers.js";
import { showingRefusal } from "../shownReplyText.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";
const gameFilterInteractions = gameFilterInteractionsModule;

type MongoCall = unknown[];

const games = [
  { key: "cs2", name: "Counter-Strike 2" },
  { key: "fortnite", name: "Fortnite" }
];

function makeSetGamesInteraction(sub: string, gameKey: string | null = "cs2") {
  return {
    commandName: "set",
    guild: { id: "guild-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommandGroup: () => "games",
      getSubcommand: () => sub,
      getString: (name: string) => name === "joc" ? gameKey : null
    },
    followUp: async () => undefined,
    reply: async () => undefined
  };
}

function makeWatchlistInteraction(sub: string, gameKey: string | null = "cs2") {
  return {
    commandName: "watchlist",
    guild: { id: "guild-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommandGroup: () => null,
      getSubcommand: () => sub,
      getString: (name: string) => name === "joc" ? gameKey : null
    },
    followUp: async () => undefined,
    reply: async () => undefined
  };
}

function makeBaseContext(calls: MongoCall[], replies: unknown[]) {
  return {
    MessageFlags: { Ephemeral: 64 },
    GuildModel: {
      updateOne: async (...args: unknown[]) => {
        calls.push(args);
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    logger: (_level: string, _context: string, ..._args: unknown[]) => undefined,
    getGuildSettings: async () => ({ _id: "guild-1", enabledGames: ["cs2"] }),
    safeDefer: async (interaction: { deferred?: boolean }) => { interaction.deferred = true; },
    safeEdit: async (_interaction: unknown, payload: unknown) => { replies.push(payload); return payload; },
    formatUserError: (_err: unknown, fallback: string) => fallback
  };
}

test("game filter factory writes /set games add through explicit deps", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = gameFilterInteractions.createGameFilterInteractionHandlers(makeBaseContext(calls, replies));

  await handlers.handleSetGames(makeSetGamesInteraction("add"), games, "add", "guild-1");

  assert.deepEqual(itemAt(calls, 0)[0], { _id: "guild-1" });
  assert.deepEqual(itemAt(calls, 0)[1], { $addToSet: { enabledGames: "cs2" } });
  assert.deepEqual(itemAt(calls, 0)[2], { upsert: true });
  assert.equal(replies[0], "OK: **Counter-Strike 2** adaugat in watchlist.");
});

test("game filter allows /set games remove for stale keys not in current config", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = gameFilterInteractions.createGameFilterInteractionHandlers(makeBaseContext(calls, replies));

  await handlers.handleSetGames(makeSetGamesInteraction("remove", "starcraft2"), games, "remove", "guild-1");

  assert.deepEqual(itemAt(calls, 0)[0], { _id: "guild-1" });
  assert.deepEqual(itemAt(calls, 0)[1], { $pull: { enabledGames: "starcraft2" } });
  assert.match(requiredText(replies[0]), /starcraft2.*scos din watchlist/);
  assert.match(requiredText(replies[0]), /cheie nu mai exista in config/,
    "must explicitly note the key was stale so operators understand the curatare");
});

test("game filter still rejects /set games add for unknown keys", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = gameFilterInteractions.createGameFilterInteractionHandlers(makeBaseContext(calls, replies));

  await showingRefusal(handlers.handleSetGames(makeSetGamesInteraction("add", "starcraft2"), games, "add", "guild-1"), text => replies.push(text));

  assert.equal(calls.length, 0, "must NOT issue a DB write for unknown add key");
  assert.match(requiredText(replies[0]), /Cheia.*nu exista in config/);
});

test("game filter reports no-op when /set games remove finds nothing to pull", async () => {

  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const context = makeBaseContext(calls, replies);
  context.GuildModel = {
    updateOne: async (...args: unknown[]) => {
      calls.push(args);
      return { matchedCount: 1, modifiedCount: 0 };
    }
  };
  const handlers = gameFilterInteractions.createGameFilterInteractionHandlers(context);

  await handlers.handleSetGames(makeSetGamesInteraction("remove", "cs2"), games, "remove", "guild-1");

  assert.match(requiredText(replies[0]), /nu era in watchlist, nimic de scos/);
});

test("watchlist show afiseaza jocurile active explicit", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = gameFilterInteractions.createGameFilterInteractionHandlers(makeBaseContext(calls, replies));

  await handlers.handleWatchlistInteraction(makeWatchlistInteraction("show"), games);

  assert.match(JSON.stringify(replies[0]), /Jocuri in watchlist/);
  assert.match(JSON.stringify(replies[0]), /Counter-Strike 2/);
});

test("game filter rejects unknown sub-commands explicitly instead of leaving deferReply hanging", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const logs: Array<[string, string, ...unknown[]]> = [];
  const context = makeBaseContext(calls, replies);
  const loggingContext = context as typeof context & { logger: (...args: [string, string, ...unknown[]]) => void };
  loggingContext.logger = (...args: [string, string, ...unknown[]]) => { logs.push(args); };
  const handlers = gameFilterInteractions.createGameFilterInteractionHandlers(loggingContext);

  await showingRefusal(handlers.handleSetGames(makeSetGamesInteraction("totally-unknown"), games, "totally-unknown", "guild-1"), text => replies.push(text));

  assert.equal(replies.length, 1, "must reply, not leave deferReply hanging");
  assert.match(requiredText(replies[0]), /totally-unknown.*nu este recunoscuta/);
  assert.ok(logs.some(([level, context]) => level === "WARN" && context === "SET_GAMES"));
});

test("game filter installer intercepts /set games si /add watchlist", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const delegated: string[] = [];
  const context = makeBaseContext(calls, replies);
  const runtime = {
    handleInteraction: routeThrough(gameFilterInteractions.buildCommandHandler(context), async interaction => {
      delegated.push(textOf(valueAt(interaction, "commandName")));
      return "delegated";
    })
  };
  await runtime.handleInteraction(makeSetGamesInteraction("remove", "fortnite"), games);
  await runtime.handleInteraction(makeVerbWatchlistInteraction("add", "cs2"), games);
  const result = await runtime.handleInteraction({
    commandName: "latest",
    guild: { id: "guild-1" },
    isChatInputCommand: () => true,
    options: { getSubcommandGroup: () => null, getSubcommand: () => "", getString: () => null }
  }, []);

  assert.deepEqual(itemAt(calls, 0)[1], { $pull: { enabledGames: "fortnite" } });
  assert.equal(replies[0], "OK: **Fortnite** scos din watchlist.");
  assert.deepEqual(itemAt(calls, 1)[1], { $addToSet: { enabledGames: "cs2" } });
  assert.equal(replies[1], "OK: **Counter-Strike 2** adaugat in watchlist.");
  assert.deepEqual(delegated, ["latest"]);
  assert.equal(result, "delegated");
});

function makeVerbWatchlistInteraction(commandName: "add" | "remove", gameKey: string | null = "cs2") {
  const base = makeWatchlistInteraction("watchlist", gameKey);
  return { ...base, commandName, options: { ...base.options, getSubcommand: () => "watchlist" } };
}

test("/add watchlist (verb in fata) adauga jocul prin handleWatchlistInteraction", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = gameFilterInteractions.createGameFilterInteractionHandlers(makeBaseContext(calls, replies));
  await handlers.handleWatchlistInteraction(makeVerbWatchlistInteraction("add", "cs2"), games);
  assert.deepEqual(itemAt(calls, 0)[1], { $addToSet: { enabledGames: "cs2" } }, "/add watchlist deriva actiunea add din commandName, nu din subcomanda");
  assert.equal(replies[0], "OK: **Counter-Strike 2** adaugat in watchlist.");
});

test("/remove watchlist (verb in fata) scoate jocul", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = gameFilterInteractions.createGameFilterInteractionHandlers(makeBaseContext(calls, replies));
  await handlers.handleWatchlistInteraction(makeVerbWatchlistInteraction("remove", "cs2"), games);
  assert.deepEqual(itemAt(calls, 0)[1], { $pull: { enabledGames: "cs2" } }, "/remove watchlist deriva actiunea remove din commandName");
});

test("raspunsurile watchlist spun cand se schimba intre toate jocurile si doar cele alese", async () => {
  const run = async (enabledGames: string[], command: "add" | "remove", key: string, modifiedCount = 1): Promise<string> => {
    const replies: unknown[] = [];
    const context = makeBaseContext([], replies);
    const handlers = gameFilterInteractions.createGameFilterInteractionHandlers({
      ...context,
      GuildModel: { updateOne: async () => ({ matchedCount: 1, modifiedCount }) },
      getGuildSettings: async () => ({ _id: "guild-1", enabledGames })
    });
    await handlers.handleWatchlistInteraction(makeVerbWatchlistInteraction(command, key), games);
    return requiredText(replies[0]);
  };
  assert.match(await run([], "add", "cs2"), /de acum sunt active doar cele din watchlist/);
  assert.match(await run(["cs2"], "remove", "cs2"), /gol acum, deci toate jocurile configurate sunt din nou active/);
  assert.doesNotMatch(await run(["cs2", "fortnite"], "remove", "cs2"), /toate jocurile/);
  assert.match(await run([], "remove", "cs2", 0), /toate jocurile configurate sunt active, inclusiv \*\*Counter-Strike 2\*\*/);
});

test("/add watchlist care esueaza la salvare este o eroare de comanda, nu un raspuns reusit", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const context = makeBaseContext(calls, replies);
  context.GuildModel = { ...context.GuildModel, updateOne: async () => { throw new Error("mongo cazut"); } };
  await assert.rejects(async () => await gameFilterInteractions.buildCommandHandler(context).handle(makeWatchlistInteraction("add", "cs2"), games), { message: "Eroare la modificarea listei de jocuri." });
  assert.equal(replies.length, 0);
});
