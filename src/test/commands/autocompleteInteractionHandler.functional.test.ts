import test from "node:test";
import { personalPriceAlertStore } from "../personalPriceAlertStore.js";
import { moderationCaseStore } from "../moderationCaseStore.js";
import { textOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import installAutocomplete from "../../features/autocomplete/commands/autocompleteInteractionHandler.js";
import { routeThrough } from "../commandChainTestKit.js";
import assert from "node:assert/strict";

type AutocompleteChoice = { name: string; value: string };

const GAMES = [
  { key: "cs2", name: "Counter-Strike 2", aliases: ["cs", "counter strike"] },
  { key: "fortnite", name: "Fortnite", aliases: ["fn"] },
  { key: "dota2", name: "Dota 2", aliases: ["dota"] },
  { key: "minecraft", name: "Minecraft", aliases: ["mc"] }
];

function makeInteraction(opts: {
  command?: string;
  isAutocomplete?: boolean;
  focused?: { name: string; value: string } | null;
  sub?: string | null;
  group?: string | null;
  guildId?: string | null;
  strings?: Record<string, string>;
}) {
  const responses: AutocompleteChoice[][] = [];
  return {
    interaction: {
      commandName: opts.command || "latest",
      guild: opts.guildId ? { id: opts.guildId } : null,
      isAutocomplete: () => opts.isAutocomplete ?? true,
      isChatInputCommand: () => false,
      options: {
        getFocused: () => opts.focused ?? null,
        getSubcommand: () => opts.sub ?? null,
        getSubcommandGroup: () => opts.group ?? null,
        getString: (name: string) => opts.strings?.[name] ?? null
      },
      respond: async (choices: AutocompleteChoice[]) => { responses.push(choices); }
    },
    responses
  };
}

function makeContext(overrides: Partial<Parameters<typeof installAutocomplete.buildCommandHandler>[0]> = {}) {
  const logs: Array<{ level: string; context: string; msg: string }> = [];
  const delegated: string[] = [];
  const deps = {
    logger: (level: string, c: string, msg: string) => { logs.push({ level, context: c, msg }); },
    getGuildSettings: async (_id: string) => null,
    ModerationCaseModel: moderationCaseStore(),
    PersonalPriceAlertModel: personalPriceAlertStore(),
    ...overrides
  };
  const context = {
    handleInteraction: routeThrough(installAutocomplete.buildCommandHandler(deps), async interaction => { delegated.push(textOf(valueAt(interaction, "commandName"))); })
  };
  return { context, logs, delegated };
}

test("autocomplete returns empty when focused option is not `joc`", async () => {
  const { context } = makeContext();
  const { interaction, responses } = makeInteraction({
    focused: { name: "value", value: "something" }
  });
  await context.handleInteraction(interaction, GAMES);
  assert.equal(responses.length, 1);
  assert.deepEqual(responses[0], []);
});

test("autocomplete suggests bot commands for /help command", async () => {
  const { context } = makeContext();
  const { interaction, responses } = makeInteraction({
    command: "help",
    focused: { name: "command", value: "overview" }
  });
  await context.handleInteraction(interaction, GAMES);
  assert.equal(responses.length, 1);
  assert.ok(responses[0].some(choice => choice.value === "/game overview"));
});

test("autocomplete suggests bot commands for /snooze command fara comenzile de control", async () => {
  const { context } = makeContext();
  const { interaction, responses } = makeInteraction({
    command: "snooze",
    focused: { name: "command", value: "latest" }
  });
  await context.handleInteraction(interaction, GAMES);
  assert.equal(responses.length, 1);
  assert.ok(responses[0].some(choice => choice.value === "/latest updates"));
  assert.ok(!responses[0].some(choice => choice.value === "/snooze"));
  assert.ok(!responses[0].some(choice => choice.value === "/unsnooze"));
});

test("autocomplete returns top matches sorted by score then alphabetically", async () => {
  const { context } = makeContext();
  const { interaction, responses } = makeInteraction({
    command: "latest",
    sub: "update",
    focused: { name: "joc", value: "d" }
  });
  await context.handleInteraction(interaction, GAMES);
  assert.equal(responses.length, 1);

  const names = responses[0].map(choice => choice.name);
  assert.ok(names[0].startsWith("Dota 2"));
});

test("autocomplete uses game.key as value by default", async () => {
  const { context } = makeContext();
  const { interaction, responses } = makeInteraction({
    command: "latest",
    sub: "update",
    focused: { name: "joc", value: "cs" }
  });
  await context.handleInteraction(interaction, GAMES);
  const choices = responses[0] as Array<{ name: string; value: string }>;
  assert.ok(choices.length > 0);
  assert.equal(choices[0].value, "cs2", "value trebuie sa fie game.key");
  assert.match(choices[0].name, /Counter-Strike 2.*cs2/);
});

test("autocomplete uses game.name as value for /dlc", async () => {
  const { context } = makeContext();
  const { interaction, responses } = makeInteraction({
    command: "dlc",
    focused: { name: "joc", value: "cs" }
  });
  await context.handleInteraction(interaction, GAMES);
  const choices = responses[0] as Array<{ name: string; value: string }>;
  assert.ok(choices.length > 0);
  assert.equal(choices[0].value, "Counter-Strike 2", "value trebuie sa fie game.name pentru steam search");
});

test("autocomplete uses game.name as value for /latest pret", async () => {
  const { context } = makeContext();
  const { interaction, responses } = makeInteraction({
    command: "latest",
    sub: "pret",
    focused: { name: "joc", value: "fort" }
  });
  await context.handleInteraction(interaction, GAMES);
  const choices = responses[0] as Array<{ name: string; value: string }>;
  assert.equal(choices[0].value, "Fortnite");
});

test("/deal-score foloseste game.name ca value (handler-ul cauta oferta dupa titlu, nu dupa cheie) (R[Major] #1)", async () => {
  const { context } = makeContext();
  const { interaction, responses } = makeInteraction({
    command: "deal-score",
    focused: { name: "game", value: "counter" }
  });
  await context.handleInteraction(interaction, GAMES);
  const choices = responses[0] as Array<{ name: string; value: string }>;
  assert.ok(choices.length > 0);
  assert.equal(choices[0].value, "Counter-Strike 2", "value trebuie sa fie numele jocului, ca sa se potriveasca cu titlul ofertei");
});

test("/set remove games restricts pool to enabledGames + stale placeholders", async () => {
  const { context } = makeContext({
    getGuildSettings: async (_id: string) => ({ enabledGames: ["cs2", "ghost_game_no_longer_in_config"] })
  });
  const { interaction, responses } = makeInteraction({
    command: "set",
    group: "remove",
    sub: "games",
    focused: { name: "joc", value: "" },
    guildId: "guild-1"
  });
  await context.handleInteraction(interaction, GAMES);
  const choices = responses[0] as Array<{ name: string; value: string }>;
  const keys = choices.map(c => c.value);
  assert.ok(keys.includes("cs2"), "cheia activa trebuie sa apara");
  assert.ok(keys.includes("ghost_game_no_longer_in_config"), "cheia stale trebuie inclusa ca placeholder");

  const staleChoice = choices.find(c => c.value === "ghost_game_no_longer_in_config");
  assert.ok(staleChoice);
  assert.match(staleChoice.name, /cheie stale/);

  assert.ok(!keys.includes("fortnite"));
  assert.ok(!keys.includes("dota2"));
});

test("/remove watchlist restricts pool to enabledGames + stale placeholders", async () => {
  const { context } = makeContext({
    getGuildSettings: async (_id: string) => ({ enabledGames: ["cs2", "ghost_game_no_longer_in_config"] })
  });
  const { interaction, responses } = makeInteraction({
    command: "remove",
    sub: "watchlist",
    focused: { name: "joc", value: "" },
    guildId: "guild-1"
  });
  await context.handleInteraction(interaction, GAMES);
  const choices = responses[0] as Array<{ name: string; value: string }>;
  const keys = choices.map(c => c.value);
  assert.ok(keys.includes("cs2"));
  assert.ok(keys.includes("ghost_game_no_longer_in_config"));
  assert.ok(!keys.includes("fortnite"));
});

test("/remove price-alert sugereaza doar jocurile care au alerte", async () => {
  const { context } = makeContext({
    getGuildSettings: async (_id: string) => ({
      priceAlerts: [
        { gameKey: "cs2" },
        { gameKey: "removed-game" }
      ]
    })
  });
  const { interaction, responses } = makeInteraction({
    command: "remove",
    sub: "price-alert",
    focused: { name: "joc", value: "" },
    guildId: "guild-1"
  });
  await context.handleInteraction(interaction, GAMES);
  const choices = responses[0] as Array<{ name: string; value: string }>;
  const keys = choices.map(choice => choice.value);
  assert.ok(keys.includes("cs2"));
  assert.ok(keys.includes("removed-game"));
  assert.ok(!keys.includes("fortnite"));
});

test("/remove watchlist (verb in fata) restrange pool-ul la enabledGames", async () => {
  const { context } = makeContext({
    getGuildSettings: async (_id: string) => ({ enabledGames: ["cs2", "ghost_game_no_longer_in_config"] })
  });
  const { interaction, responses } = makeInteraction({
    command: "remove",
    sub: "watchlist",
    focused: { name: "joc", value: "" },
    guildId: "guild-1"
  });
  await context.handleInteraction(interaction, GAMES);
  const keys = (responses[0] as Array<{ value: string }>).map(c => c.value);
  assert.ok(keys.includes("cs2"));
  assert.ok(keys.includes("ghost_game_no_longer_in_config"));
  assert.ok(!keys.includes("fortnite"), "/remove watchlist foloseste pool-ul restrans, nu toate jocurile");
});

test("/remove price-alert (verb in fata) sugereaza doar jocurile cu alerte", async () => {
  const { context } = makeContext({
    getGuildSettings: async (_id: string) => ({ priceAlerts: [{ gameKey: "cs2" }, { gameKey: "removed-game" }] })
  });
  const { interaction, responses } = makeInteraction({
    command: "remove",
    sub: "price-alert",
    focused: { name: "joc", value: "" },
    guildId: "guild-1"
  });
  await context.handleInteraction(interaction, GAMES);
  const keys = (responses[0] as Array<{ value: string }>).map(c => c.value);
  assert.ok(keys.includes("cs2"));
  assert.ok(keys.includes("removed-game"));
  assert.ok(!keys.includes("fortnite"));
});

test("/notification preview sugereaza numai comenzile cu template activ", async () => {
  const { context } = makeContext();
  const { interaction, responses } = makeInteraction({
    command: "notification",
    sub: "preview",
    focused: { name: "command", value: "" },
    guildId: "guild-1"
  });
  await context.handleInteraction(interaction, GAMES);
  assert.deepEqual(responses[0].map(choice => choice.value), ["/start updates", "/start reduceri", "/youtube notify on"]);
});

test("/youtube channel-route remove sugereaza toate si rutele canalului ales", async () => {
  const { context } = makeContext({
    getGuildSettings: async () => ({
      youtubeChannelRoutes: [{
        channelId: "UC123",
        discordChannelIds: ["123456789012345678", "987654321098765432"]
      }]
    })
  });
  const { interaction, responses } = makeInteraction({
    command: "youtube",
    group: "remove",
    sub: "channel-route",
    focused: { name: "discord", value: "" },
    guildId: "guild-1",
    strings: { canal: "UC123" }
  });
  await context.handleInteraction(interaction, GAMES);
  assert.deepEqual(
    responses[0].map(choice => choice.value),
    ["toate", "123456789012345678", "987654321098765432"]
  );
});

test("/youtube remove channel-route arata rutele si cand canalul este scris dupa nume", async () => {
  const { context } = makeContext({
    getGuildSettings: async () => ({
      youtubeChannels: [{ channelId: "UC123", channelName: "Canal Test" }],
      youtubeChannelRoutes: [{ channelId: "UC123", discordChannelIds: ["123456789012345678"] }]
    })
  });
  const { interaction, responses } = makeInteraction({
    command: "youtube", group: "remove", sub: "channel-route",
    focused: { name: "discord", value: "" }, guildId: "guild-1", strings: { canal: "canal test" }
  });
  await context.handleInteraction(interaction, GAMES);
  assert.deepEqual(responses[0].map(choice => choice.value), ["toate", "123456789012345678"]);
});

test("/youtube title-filter remove sugereaza numai valorile configurate", async () => {
  const { context } = makeContext({
    getGuildSettings: async () => ({
      youtubeTitleIncludeWords: ["patch notes", "update"]
    })
  });
  const { interaction, responses } = makeInteraction({
    command: "youtube",
    group: "remove",
    sub: "title-filter",
    focused: { name: "word", value: "patch" },
    guildId: "guild-1"
  });
  await context.handleInteraction(interaction, GAMES);
  assert.deepEqual(responses[0], [{ name: "patch notes", value: "patch notes" }]);
});

test("/set games remove without guild context falls back to full games pool (no crash)", async () => {
  const { context, logs } = makeContext({
    getGuildSettings: async () => { throw new Error("trebuie sa nu fie apelat"); }
  });
  const { interaction, responses } = makeInteraction({
    command: "set",
    group: "games",
    sub: "remove",
    focused: { name: "joc", value: "" },
    guildId: null
  });
  await context.handleInteraction(interaction, GAMES);
  const choices = responses[0] as Array<{ name: string; value: string }>;
  assert.ok(choices.length > 0, "trebuie sa raspunda cu pool-ul default fara crash");
  assert.equal(logs.filter(l => /Nu am putut citi/.test(l.msg)).length, 0, "fara WARN inselator");
});

test("autocomplete falls back to default pool on getGuildSettings throw (logs WARN)", async () => {
  const { context, logs } = makeContext({
    getGuildSettings: async () => { throw new Error("mongo down"); }
  });
  const { interaction, responses } = makeInteraction({
    command: "set",
    group: "remove",
    sub: "games",
    focused: { name: "joc", value: "" },
    guildId: "guild-1"
  });
  await context.handleInteraction(interaction, GAMES);
  assert.equal(responses.length, 1, "trebuie sa raspunda cu fallback");
  assert.ok(logs.some(l => l.level === "WARN" && l.context === "AUTOCOMPLETE"));
});

test("non-autocomplete interactions are delegated to next handler", async () => {
  const { context, delegated } = makeContext();
  const { interaction } = makeInteraction({
    command: "ping",
    isAutocomplete: false,
    focused: null
  });
  await context.handleInteraction(interaction, GAMES);
  assert.deepEqual(delegated, ["ping"]);
});

test("respond rejection is swallowed (Discord side closed connection)", async () => {
  const { context } = makeContext();
  const interaction = {
    commandName: "latest",
    guild: null,
    isAutocomplete: () => true,
    isChatInputCommand: () => false,
    options: {
      getFocused: () => ({ name: "joc", value: "cs" }),
      getSubcommand: () => "update",
      getSubcommandGroup: () => null,
      getString: () => null
    },
    respond: async () => { throw new Error("Unknown interaction (10062)"); }
  };

  await context.handleInteraction(interaction, GAMES);
});

test("autocomplete accepta optiunea game si trimite game.name pe comenzile game-info si /price-check", async () => {
  const { context } = makeContext();
  for (const [command, sub, option] of [["review-trend", "game", "game"], ["game", "crossplay", "joc"], ["game", "platforms", "joc"], ["game", "co-op", "joc"], ["game", "size", "joc"]] as const) {
    const { interaction, responses } = makeInteraction({
      command,
      sub,
      focused: { name: option, value: "cs" }
    });
    await context.handleInteraction(interaction, GAMES);
    assert.ok(responses[0].length > 0, `${command} ${sub} trebuie sa returneze optiuni`);
    assert.equal(responses[0][0].value, "Counter-Strike 2");
  }
  const sys = makeInteraction({
    command: "system",
    group: "requirements",
    sub: "game",
    focused: { name: "game", value: "cs" }
  });
  await context.handleInteraction(sys.interaction, GAMES);
  assert.ok(sys.responses[0].length > 0);
  assert.equal(sys.responses[0][0].value, "Counter-Strike 2");

  const price = makeInteraction({
    command: "price-check",
    focused: { name: "joc", value: "cs" }
  });
  await context.handleInteraction(price.interaction, GAMES);
  assert.ok(price.responses[0].length > 0);
  assert.equal(price.responses[0][0].value, "Counter-Strike 2");
});

test("comenzile de stergere sugereaza exact ce este salvat pe server", async () => {
  const { context } = makeContext({
    getGuildSettings: async () => ({
      gameAliases: { cs2: ["zebra", "csgo"], dota2: ["d2"] },
      futureReleaseGames: [{ gameName: "gta 6" }, { gameName: "x".repeat(110) }],
      watchlistGameSuggestions: [{ gameName: "hades 2" }, { gameName: "silksong" }]
    })
  });
  const suggest = async (command: string, sub: string, name: string, value = "", strings: Record<string, string> = {}): Promise<string[]> => {
    const { interaction, responses } = makeInteraction({ command, sub, guildId: "g1", focused: { name, value }, strings });
    await context.handleInteraction(interaction, GAMES);
    return responses[0].map(choice => choice.value);
  };

  assert.deepEqual(await suggest("game-alias", "remove", "alias", "", { joc: "cs2" }), ["csgo", "zebra"]);
  assert.deepEqual(await suggest("game-alias", "remove", "alias", "", { joc: "Dota 2" }), ["d2"]);
  assert.deepEqual(await suggest("game-alias", "remove", "alias"), [], "fara joc ales nu se sugereaza aliasurile altui joc");
  assert.deepEqual(await suggest("future-release", "delete", "game"), ["gta 6"], "Discord refuza valori peste 100 de caractere");
  assert.deepEqual(await suggest("watchlist-game", "delete", "game", "HAD"), ["hades 2"]);
  assert.deepEqual(await suggest("delete", "watchlist-game", "game"), ["hades 2", "silksong"]);
  assert.deepEqual(await suggest("watchlist-game", "add", "game"), [], "la adaugare nu se sugereaza propunerile existente");
});

test("/personal-price-alert remove sugereaza doar alertele celui care scrie", async () => {
  const alert = (userId: string, gameKey: string, gameName: string) => ({
    _id: `${userId}:${gameKey}`, userId, gameKey, gameName, threshold: 5, currency: "EUR", language: "ro", createdAt: new Date(), pausedAt: null
  });
  const { context } = makeContext({ PersonalPriceAlertModel: personalPriceAlertStore([alert("u1", "steam-400", "Portal"), alert("u2", "steam-620", "Portal 2")]) });
  const { interaction, responses } = makeInteraction({ command: "personal-price-alert", sub: "remove", focused: { name: "joc", value: "" } });
  await context.handleInteraction({ ...interaction, user: { id: "u1" } }, GAMES);
  assert.deepEqual(responses[0], [{ name: "Portal", value: "steam-400" }]);
});
