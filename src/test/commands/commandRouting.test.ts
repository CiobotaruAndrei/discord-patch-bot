import { realSlashCommandDefinitions } from "../slashDefinitionsTestKit.js";
import { createCommandHandlerDescriptors } from "../../features/command-registry/commandHandlerDescriptors.js";
import type { CommandHandler } from "../../features/command-registry/commandHandler.js";
import type { CommandDomainDeps } from "../../features/command-registry/commandDomainDeps.js";
import { everyKeyContext, moduleContext } from "../moduleContextStub.js";
import test from "node:test";
import assert from "node:assert/strict";


type AllDomainDeps = CommandDomainDeps["routing"] & CommandDomainDeps["core"] & CommandDomainDeps["admin"] & CommandDomainDeps["notifications"]
  & CommandDomainDeps["youtube"] & CommandDomainDeps["game-info"] & CommandDomainDeps["configuration"];

const deepStub: Record<string, unknown> = everyKeyContext<Record<string, unknown>>(() => deepStub);
const stubContext = moduleContext<AllDomainDeps>(deepStub);

const TEST_KEY_BY_DESCRIPTOR: Readonly<Record<string, string>> = {
  "autocomplete": "autocomplete",
  "dlc": "dlc",
  "source-status": "sources",
  "configuration": "config",
  "configuration-admin": "guildConfigAdmin",
  "admin-access": "adminCommandAccess",
  "price-alert": "priceAlert",
  "personal-price-alert": "personalPriceAlert",
  "moderation-appeal": "moderationAppeal",
  "backup": "backup",
  "audit-log": "auditLog",
  "suggest-command": "suggestCommand",
  "watchlist-suggestion": "watchlistGame",
  "future-release": "futureRelease",
  "deal-score": "dealScore",
  "game-overview": "gameOverview",
  "player-count": "playerAnalytics",
  "coverage-alias": "coverageAlias",
  "template-preview": "templatePreview",
  "game-info": "gameInfo",
  "maintenance": "maintenance",
  "price-check": "priceCheck",
  "youtube": "youtube",
  "snooze": "snooze",
  "health": "health",
  "report": "report",
  "status": "status",
  "latest": "latest",
  "set": "set",
  "role-ping": "setRole",
  "game-filter": "setGames",
  "setup": "setup",
  "subscription": "subscription",
  "security": "security",
  "moderation": "moderation",
  "permission-request": "permissionRequest",
  "protected-resource": "protectedResource",
  "anti-raid": "antiRaid",
  "security-overview": "securityOverview",
  "ad-protection": "adProtection",
  "help": "help",
  "simple": "simple"
};

const descriptors = createCommandHandlerDescriptors().filter(descriptor => descriptor.id !== "fallback");

const handlers: Record<string, CommandHandler> = Object.fromEntries(
  descriptors.map(descriptor => [TEST_KEY_BY_DESCRIPTOR[descriptor.id] ?? descriptor.id, descriptor.buildFrom(stubContext)])
);

test("fiecare descriptor de handler are o cheie de test (registrul si testul nu deriva)", () => {
  assert.deepEqual(descriptors.map(descriptor => descriptor.id).filter(id => !(id in TEST_KEY_BY_DESCRIPTOR)), []);
});

function chatInput(commandName: string, group: string | null = null, subcommand = "x"): unknown {
  return {
    isChatInputCommand: () => true,
    isAutocomplete: () => false,
    guild: { id: "guild-1" },
    commandName,
    options: {
      getSubcommandGroup: (_required?: boolean) => group,
      getSubcommand: () => subcommand
    }
  };
}

function autocompleteInteraction(commandName: string): unknown {
  return {
    isChatInputCommand: () => false,
    isAutocomplete: () => true,
    guild: { id: "guild-1" },
    commandName,
    options: { getSubcommandGroup: () => null, getSubcommand: () => "x" }
  };
}

function soleClaimant(interaction: unknown): string[] {
  return Object.entries(handlers)
    .filter(([, handler]) => handler.canHandle(interaction) === true)
    .map(([key]) => key);
}

function definedTopLevelCommands(): string[] {
  return realSlashCommandDefinitions().map(def => def.name);
}

const expectedOwnerByCommand: Record<string, string> = {
  ping: "simple",
  games: "simple",
  help: "help",
  config: "config",
  "reset-config": "guildConfigAdmin",
  "admin-alerts": "guildConfigAdmin",
  "admin-command-access": "adminCommandAccess",
  delete: "adminCommandAccess",
  "price-alert": "priceAlert",
  "personal-price-alert": "personalPriceAlert",
  contest: "moderationAppeal",
  "contest-list": "moderationAppeal",
  backup: "backup",
  "bot-log": "auditLog",
  "server-log": "auditLog",
  "price-check": "priceCheck",
  "deal-score": "dealScore",
  "suggest-command": "suggestCommand",
  "watchlist-game": "watchlistGame",
  "future-release": "futureRelease",
  best: "gameInfo",
  ending: "gameInfo",
  "review-trend": "gameInfo",
  crossplay: "gameInfo",
  platforms: "gameInfo",
  "co-op": "gameInfo",
  system: "gameInfo",
  "game-size": "gameInfo",
  "player-count": "playerAnalytics",
  game: "gameOverview",
  top: "gameInfo",
  maintenance: "maintenance",
  youtube: "youtube",
  snooze: "snooze",
  unsnooze: "snooze",
  setup: "setup",
  start: "subscription",
  stop: "subscription",
  set: "set",
  watchlist: "setGames",
  latest: "latest",
  dlc: "dlc",
  status: "status",
  sources: "sources",
  report: "report",
  health: "health",
  template: "templatePreview",
  notification: "templatePreview",
  "game-alias": "coverageAlias"
  ,"lock-channel": "security"
  ,"unlock-channel": "security"
  ,"purge": "security"
  ,"purge-amount": "security"
  ,"timeout": "moderation"
  ,"remove-timeout": "moderation"
  ,"timeout-list": "moderation"
  ,"mute": "moderation"
  ,"unmute": "moderation"
  ,"mute-list": "moderation"
  ,"kick": "moderation"
  ,"ban": "moderation"
  ,"unban": "moderation"
  ,"warn": "moderation"
  ,"remove-warn": "moderation"
  ,"warn-list": "moderation"
  ,"warn-ban-limit": "moderation"
  ,"permission-request": "permissionRequest"
  ,"permission-requests": "permissionRequest"
  ,"protected-resource": "protectedResource"
  ,"anti-raid": "antiRaid"
  ,"security-log": "securityOverview"
  ,"security-status": "securityOverview"
  ,"ad-request": "adProtection"
  ,"ad-permissions": "adProtection"
  ,"ad-attempts": "adProtection"
};

const MULTIPLEXED_VERB_COMMANDS = new Set(["add", "remove", "list", "delete"]);

test("routing: fiecare slash command top-level e revendicat de exact un handler (din slash definitions)", () => {
  const commands = definedTopLevelCommands();
  assert.ok(commands.length > 0, "buildSlashCommandDefinitions intoarce comenzi");

  for (const command of commands) {
    if (MULTIPLEXED_VERB_COMMANDS.has(command)) continue;
    const expectedOwner = expectedOwnerByCommand[command];
    assert.ok(expectedOwner, `comanda /${command} are un handler asteptat in tabel (familie noua = adauga maparea + buildCommandHandler)`);

    const subcommand = command === "sources" ? "status"
      : command === "delete" ? "admin-command-access"
      : command === "player-count" ? "trend"
      : command === "game" ? "overview"
      : command === "template" ? "set"
      : command === "notification" ? "preview"
      : command === "game-alias" ? "list"
      : "x";
    const claimants = soleClaimant(chatInput(command, null, subcommand));
    assert.deepEqual(claimants, [expectedOwner], `/${command} e rutat exact catre handler-ul ${expectedOwner}, nimic altceva nu il revendica`);
  }
});

test("routing: /add si /remove sunt multiplexate pe subcomanda catre handler-ul resursei", () => {
  const commands = definedTopLevelCommands();
  assert.ok(commands.includes("add") && commands.includes("remove"), "definitiile contin /add si /remove");

  assert.deepEqual(soleClaimant(chatInput("add", null, "price-alert")), ["priceAlert"], "/add price-alert -> priceAlert");
  assert.deepEqual(soleClaimant(chatInput("add", null, "watchlist")), ["setGames"], "/add watchlist -> gameFilterHandlers");
  assert.deepEqual(soleClaimant(chatInput("add", null, "backup")), ["backup"], "/add backup -> backup");
  assert.deepEqual(soleClaimant(chatInput("add", null, "suggestion")), ["suggestCommand"], "/add suggestion -> suggestCommand");
  assert.deepEqual(soleClaimant(chatInput("add", null, "watchlist-game")), ["watchlistGame"], "/add watchlist-game -> watchlistGame");
  assert.deepEqual(soleClaimant(chatInput("list", null, "suggest-command")), ["suggestCommand"], "/list suggest-command -> suggestCommand");
  assert.deepEqual(soleClaimant(chatInput("delete", null, "suggest-command")), ["suggestCommand"], "/delete suggest-command -> suggestCommand");
  assert.deepEqual(soleClaimant(chatInput("delete", null, "watchlist-game")), ["watchlistGame"], "/delete watchlist-game -> watchlistGame");
  assert.deepEqual(soleClaimant(chatInput("delete", null, "admin-command-access")), ["adminCommandAccess"], "/delete admin-command-access -> adminCommandAccess");
  assert.deepEqual(soleClaimant(chatInput("remove", null, "price-alert")), ["priceAlert"], "/remove price-alert -> priceAlert");
  assert.deepEqual(soleClaimant(chatInput("remove", null, "watchlist")), ["setGames"], "/remove watchlist -> gameFilterHandlers");
});

test("routing: subcomenzile /set sunt rutate catre handler-e distincte si mutual-exclusive", () => {
  assert.deepEqual(soleClaimant(chatInput("set", null)), ["set"], "/set fara grup -> setInteractionHandler");
  assert.deepEqual(soleClaimant(chatInput("set", null, "admin-command-access")), ["adminCommandAccess"], "/set admin-command-access -> adminCommandAccessHandler");
  assert.deepEqual(soleClaimant(chatInput("set", "games")), ["setGames"], "/set games -> gameFilterHandlers");
  assert.deepEqual(soleClaimant(chatInput("set", "role")), ["setRole"], "/set role -> rolePingHandlers");
});

test("routing: interactiunile de autocomplete sunt rutate catre autocompleteHandler, nu catre handler-ele de comenzi", () => {
  assert.deepEqual(soleClaimant(autocompleteInteraction("latest")), ["autocomplete"], "autocomplete (orice comanda) -> autocompleteInteractionHandler");
});

test("routing: un handler de comanda nu revendica comanda altui handler", () => {
  assert.equal(handlers.latest.canHandle(chatInput("dlc")), false, "handler-ul /latest nu revendica /dlc");
  assert.equal(handlers.dlc.canHandle(chatInput("status")), false, "handler-ul /dlc nu revendica /status");
  assert.equal(handlers.status.canHandle(chatInput("latest")), false, "handler-ul /status nu revendica /latest");
  assert.equal(handlers.set.canHandle(chatInput("set", "games")), false, "handler-ul /set direct nu revendica /set games");
  assert.equal(handlers.health.canHandle(autocompleteInteraction("health")), false, "un handler de comanda nu revendica autocomplete");
});

test("routing: toate familiile de comenzi din tabel au un handler care le revendica", () => {
  for (const [command, owner] of Object.entries(expectedOwnerByCommand)) {
    const group = command === "set" ? null : null;
    const subcommand = command === "sources" ? "status"
      : command === "delete" ? "admin-command-access"
      : command === "player-count" ? "trend"
      : command === "game" ? "overview"
      : command === "template" ? "set"
      : command === "notification" ? "preview"
      : command === "game-alias" ? "list"
      : "x";
    assert.equal(handlers[owner].canHandle(chatInput(command, group, subcommand)), true, `${owner} revendica /${command}`);
  }
});
