import test from "node:test";
import type { Interaction } from "discord.js";
import { moduleContext } from "../moduleContextStub.js";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";
import { textFrom } from "../../shared/plainValues.js";

process.env.MONGO_URI ||= "mongodb://localhost:27017/discord-patch-bot-test";
process.env.DISCORD_TOKEN ||= "test_discord_token";
process.env.DISCORD_CLIENT_ID ||= "test_discord_client_id";
process.env.METRICS_PUBLIC ||= "true";



const commandRegistry = (await import("../../features/command-registry/commandRegistry.js")).default;
const { commandInputWith, commandRuntimeInput } = await import("./commandTestInput.js");

const requiredKeys = [
  "cleanCache",
  "getCacheSizes",
  "setGlobalCacheTtl",
  "setUpdatesCache",
  "setDealsCache",
  "drainOutbox",
  "buildOptimizedGameList",
  "registerSlashCommands",
  "buildSlashCommandDefinitions",
  "handleInteraction",
  "buildHelpEmbed",
  "findGameAndSuggestion",
  "getFindGameCacheSize",
  "clearFindGameCache",
  "formatUserError",
  "canSendEmbeds"
];

test("command registry compune explicit toate functiile cerute, fara installers dinamici", () => {
  const registry = commandRegistry.createCommandRegistry(commandInputWith({ getGuildSettings: async () => null }));
  for (const key of requiredKeys) {
    assert.equal(typeof (registry as Record<string, unknown>)[key], "function", `registry expune ${key} ca functie dupa compunerea explicita prin factory-uri`);
  }
});

test("createCommandRegistry intoarce un registru proaspat si izolat la fiecare apel", () => {
  const first = commandRegistry.createCommandRegistry(commandInputWith({ getGuildSettings: async () => null }));
  const second = commandRegistry.createCommandRegistry(commandInputWith({ getGuildSettings: async () => null }));

  assert.notEqual(first, second);
  assert.equal(typeof first.handleInteraction, "function");
  assert.equal(typeof second.handleInteraction, "function");
  assert.notEqual(first.handleInteraction, second.handleInteraction);
});

test("createCommandRegistry intoarce un registru INGHETAT (imutabil), compus prin createAppServices fara mutatie in-place (R14 #4)", () => {
  const registry = commandRegistry.createCommandRegistry(commandInputWith({ getGuildSettings: async () => null }));
  assert.ok(Object.isFrozen(registry), "registrul public e inghetat: consumatorii nu mai pot muta wiring-ul dupa compunere");
  const before = registry.handleInteraction;
  try {
    (registry as Record<string, unknown>).handleInteraction = () => undefined;
  } catch {
    assert.ok(true);
  }
  assert.equal(registry.handleInteraction, before, "o scriere pe registrul inghetat nu schimba valoarea (ignorata sau aruncata)");
  assert.ok(registry.periodicChecks.length > 0, "contractul inchis ramane complet");
});

test("dispatcher: /help este rutat catre handler-ul de help prin canHandle loop", async () => {
  const registry = commandRegistry.createCommandRegistry(commandInputWith({ getGuildSettings: async () => null }));
  let captured: Record<string, unknown> | null = null;
  const interaction = {
    isChatInputCommand: () => true,
    isAutocomplete: () => false,
    guild: { id: "g1" },
    user: { id: "u1" },
    commandName: "help",
    deferred: false,
    replied: false,
    reply: async (payload: Record<string, unknown>) => { captured = payload; return payload; }
  };

  await registry.handleInteraction(moduleContext<Interaction>(interaction), []);

  const reply = captured as Record<string, unknown> | null;
  assert.ok(reply, "handler-ul de help a apelat reply()");
  assert.ok(Array.isArray(reply?.embeds), "raspunsul /help contine embeds");
});

test("dispatcher: o comanda necunoscuta cade pe fallback (canHandle mereu true, ultimul)", async () => {
  const registry = commandRegistry.createCommandRegistry(commandInputWith({ getGuildSettings: async () => null }));
  const captured: Array<{ content?: string }> = [];
  const interaction = {
    isChatInputCommand: () => true,
    isAutocomplete: () => false,
    guild: { id: "g1" },
    user: { id: "u1" },
    commandName: "comanda-inexistenta",
    deferred: false,
    replied: false,
    reply: async (payload: { content?: string }) => { captured.push(payload); return payload; }
  };

  await registry.handleInteraction(moduleContext<Interaction>(interaction), []);

  const reply = captured.at(0);
  assert.ok(reply, "fallback a apelat reply()");
  assert.match(String(reply?.content ?? ""), /nu este recunoscuta/);
});

test("dispatcher: comanda admin de la non-admin e blocata de pre-check inainte de orice handler", async () => {
  const registry = commandRegistry.createCommandRegistry(commandInputWith({ getGuildSettings: async () => null }));
  const captured: Array<{ content?: string }> = [];
  const interaction = {
    isChatInputCommand: () => true,
    isAutocomplete: () => false,
    guild: { id: "g1" },
    user: { id: "u1" },
    commandName: "health",
    memberPermissions: { has: () => false },
    deferred: false,
    replied: false,
    reply: async (payload: { content?: string }) => { captured.push(payload); return payload; }
  };

  await registry.handleInteraction(moduleContext<Interaction>(interaction), []);

  const reply = captured.at(0);
  assert.ok(reply, "pre-check-ul admin a apelat reply() de respingere");
  assert.equal(String(reply?.content ?? ""), "Acces refuzat.");
});

function makeChatInput(commandName: string, options: { admin?: boolean } = {}) {
  const captured: { payload: unknown } = { payload: null };
  const record = async (payload: unknown) => { captured.payload = payload; return payload; };
  const interaction = {
    isChatInputCommand: () => true,
    isAutocomplete: () => false,
    guild: { id: "g1" },
    user: { id: "u1" },
    commandName,
    memberPermissions: { has: () => options.admin === true },
    deferred: false,
    replied: false,
    reply: record,
    deferReply: record,
    editReply: record,
    followUp: record,
    options: { getSubcommandGroup: () => null, getSubcommand: () => "x", getString: () => null }
  };
  return { interaction, captured };
}

test("dispatcher: toate comenzile admin de la non-admin sunt blocate de pre-check (registry real, table-driven)", async () => {
  const registry = commandRegistry.createCommandRegistry(commandInputWith({ getGuildSettings: async () => null }));
  for (const command of [
    "start", "stop", "set", "template", "notification", "game-alias", "health", "config", "reset-config",
    "admin-alerts", "price-alert", "sources", "watchlist", "snooze", "unsnooze",
    "backup", "bot-log", "server-log", "future-release", "maintenance", "admin-command-access", "delete"
  ]) {
    const { interaction, captured } = makeChatInput(command, { admin: false });
    await registry.handleInteraction(moduleContext<Interaction>(interaction), []);
    const payload = captured.payload;
    assert.ok(payload, `/${command} a primit un raspuns (pre-check-ul admin a rulat in dispatcher)`);
    assert.equal(textFrom(valueAt(payload, "content")), "Acces refuzat.", `/${command} blocat de pre-check inainte de handler`);
  }
});

test("dispatcher: /ping si /games sunt rutate prin registry catre handler-ul lor si raspund (registry real)", async () => {
  const registry = commandRegistry.createCommandRegistry(commandInputWith({ getGuildSettings: async () => null }));
  const games = [{ key: "cs2", name: "CS2" }];
  for (const command of ["ping", "games"]) {
    const { interaction, captured } = makeChatInput(command);
    await registry.handleInteraction(moduleContext<Interaction>(interaction), games);
    assert.ok(captured.payload, `/${command} a fost rutat la handler-ul sau si a raspuns (dispatchCommand -> handle)`);
  }
});

test("createCommandRuntimeDependencies returns a fresh, isolated base on every call", async () => {
  const { createCommandRuntimeDependencies } = await import("../../features/command-runtime/commandRuntimeDependencies.js");

  const first = createCommandRuntimeDependencies(commandRuntimeInput);
  const second = createCommandRuntimeDependencies(commandRuntimeInput);

  assert.notEqual(first, second);
  assert.equal(typeof first.discord.EmbedBuilder, "function");
  assert.equal(typeof first.discord.crypto, "object");

  const firstPlatform = first.platform as Record<string, unknown>;
  const secondPlatform = second.platform as Record<string, unknown>;
  firstPlatform.handleInteraction = () => "installed";
  assert.equal(secondPlatform.handleInteraction, undefined);
});
