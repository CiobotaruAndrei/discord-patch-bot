import test from "node:test";
import assert from "node:assert/strict";

import { isCommand, matchesCommandAnywhere, matchesGuildCommand, readInteractionSource, receivedSubcommand, subcommandOf } from "../../features/command-registry/commandMatch.js";

function makeInteraction(opts: {
  commandName?: string;
  chatInput?: boolean;
  guild?: unknown;
  group?: string | null;
  subcommand?: string | null;
  subcommandThrows?: boolean;
}) {
  return {
    commandName: opts.commandName,
    guild: "guild" in opts ? opts.guild : { id: "g1" },
    isChatInputCommand: () => opts.chatInput ?? true,
    options: {
      getSubcommandGroup: () => opts.group ?? null,
      getSubcommand: () => {
        if (opts.subcommandThrows) throw new Error("no subcommand");
        return opts.subcommand ?? null;
      }
    }
  };
}

test("o comanda se potriveste numai daca vine ca slash command", () => {
  assert.equal(matchesGuildCommand(makeInteraction({ commandName: "config", chatInput: false }), "config"), false);
  assert.equal(matchesGuildCommand(null, "config"), false);
  assert.equal(matchesGuildCommand("config", "config"), false);
  assert.equal(matchesGuildCommand(makeInteraction({}), "config"), false);
});

test("comenzile de server cer serverul, celelalte merg si in mesaje private", () => {
  const inDm = makeInteraction({ commandName: "health", guild: null });
  assert.equal(matchesGuildCommand(inDm, "health"), false);
  assert.equal(matchesCommandAnywhere(inDm, "health"), true);
  assert.equal(matchesGuildCommand(makeInteraction({ commandName: "health" }), "health"), true);
});

test("prefixul acopera comanda intreaga, un grup sau o singura subcomanda", () => {
  const addGames = makeInteraction({ commandName: "set", group: "add", subcommand: "games" });
  assert.equal(isCommand(addGames, "set"), true);
  assert.equal(isCommand(addGames, "set add"), true);
  assert.equal(isCommand(addGames, "set add games"), true);
  assert.equal(isCommand(addGames, "set remove games", "set games"), false);
  assert.equal(isCommand(makeInteraction({ commandName: "bot-log", subcommand: "older" }), "server-log", "bot-log older"), true);
});

test("un nume care incepe la fel nu este aceeasi comanda", () => {
  assert.equal(isCommand(makeInteraction({ commandName: "contest-list" }), "contest"), false);
  assert.equal(isCommand(makeInteraction({ commandName: "contest" }), "contest-list"), false);
  assert.equal(isCommand(makeInteraction({ commandName: "purge-amount" }), "purge"), false);
});

test("subcomenzile citite sunt numai cele care exista la acea comanda", () => {
  const add = makeInteraction({ commandName: "warn", subcommand: "add" });
  assert.equal(subcommandOf(add, "warn", ["add", "remove"]), "add");
  assert.equal(subcommandOf(add, "timeout", ["add"]), null);
  const unknown = makeInteraction({ commandName: "warn", subcommand: "viitoare" });
  assert.equal(subcommandOf(unknown, "warn", ["add", "remove"]), null);
  assert.equal(receivedSubcommand(unknown), "viitoare", "mesajul de eroare arata ce a trimis Discord");
});

test("o citire care arunca sau lipseste inseamna fara subcomanda", () => {
  assert.equal(isCommand(makeInteraction({ commandName: "sources", subcommandThrows: true }), "sources status"), false);
  const bare = { commandName: "sources", guild: { id: "g1" }, isChatInputCommand: () => true };
  assert.equal(matchesGuildCommand(bare, "sources status"), false);
  assert.equal(matchesGuildCommand(bare, "sources"), true);
});

test("sursa interactiunii se citeste fara sa arunce pe obiecte incomplete", () => {
  assert.deepEqual(readInteractionSource(null), { kind: "other", customId: "", inGuild: false });
  assert.deepEqual(readInteractionSource({ isButton: () => true, customId: "ad-request:1", guild: {} }), { kind: "button", customId: "ad-request:1", inGuild: true });
  assert.equal(readInteractionSource({ isAutocomplete: () => true }).kind, "autocomplete");
});
