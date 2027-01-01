import test from "node:test";
import { listOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import assert from "node:assert/strict";
import overviewHandler from "../../features/game-info/commands/gameOverviewInteractionHandler.js";
import dealScoreHandler from "../../features/game-info/commands/dealScoreInteractionHandler.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import type { PriceValue } from "../../shared/currencyTypes.js";
import type { GameConfig } from "../../config/configTypes.js";
import { requiredText } from "../requiredValues.js";

test("game overview pastreaza rezultatele utile cand sursele independente esueaza", async () => {
  const edits: unknown[] = [];
  const game: GameConfig = { key: "cs2", name: "Counter-Strike 2", type: "steam", appId: "730" };
  const overview = overviewHandler.createGameOverviewHandler({
    recordDealPriceSnapshots: async () => 0,
    readDealPriceHistory: async () => [],
    logger: () => undefined,
    enforceCooldown: async () => true,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => { edits.push(payload); return payload; },
    findGameAndSuggestion: () => ({ game, suggestion: null }),
    executeFetchWithCircuitBreaker: async () => ({
      game,
      latest: { id: "u1", title: "Patch 2.0", link: "https://example.com/update", excerpt: "", fullText: "", image: null, thumbnail: null, timestamp: new Date().toISOString() },
      error: null
    }),
    getDealsCacheData: () => null,
    setDealsCache: () => undefined,
    fetchDeals: async () => { throw new Error("deals offline"); },
    fetchSteamCurrentPlayers: async () => { throw new Error("steam offline"); },
    fetchGameStatusSummary: async () => ({ state: "online", label: "Online", detail: "OK", checkedAt: new Date(), statusUrl: "" }),
    getGuildSettings: async () => ({ _id: "guild-1", enabledGames: ["cs2"], currency: "EUR" }),
    getCurrencyConfig: () => ({ cc: "RO" }),
    formatPrice: (value: PriceValue) => String(value),
    fetchGameDlcs: async () => ({ status: "unavailable" }),
    DEFAULT_CURRENCY: "EUR"
  });
  await overview.handle({
    commandName: "game",
    guild: { id: "guild-1" },
    options: { getString: () => "cs2" }
  }, [game]);
  const payload = edits[0];
  const fields = new Map(listOf(valueAt(payload, "embeds", 0, "fields")).map(field => [valueAt(field, "name"), valueAt(field, "value")]));
  assert.match(requiredText(fields.get("Ultimul update")), /Patch 2.0/);
  assert.match(requiredText(fields.get("Server status")), /Online/);
  assert.match(requiredText(fields.get("Cea mai buna oferta")), /Magazinele nu raspund acum/);
  assert.match(requiredText(fields.get("DLC-uri recente")), /Pagina Steam nu a putut fi citita/);
  assert.match(requiredText(fields.get("Player count")), /indisponibil/i);
  assert.equal(listOf(valueAt(payload, "embeds", 0, "fields")).length, 7);
});

test("game overview foloseste istoricul de preturi pentru Deal score cand exista snapshot-uri", async () => {
  const edits: unknown[] = [];
  const game: GameConfig = { key: "cs2", name: "Counter-Strike 2", type: "steam", appId: "730" };
  const overview = overviewHandler.createGameOverviewHandler({
    recordDealPriceSnapshots: async () => 0,
    logger: () => undefined,
    enforceCooldown: async () => true,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => { edits.push(payload); return payload; },
    findGameAndSuggestion: () => ({ game, suggestion: null }),
    executeFetchWithCircuitBreaker: async () => ({ game, latest: null, error: null }),
    getDealsCacheData: () => [{
      id: "steam_730",
      title: "Counter-Strike 2",
      salePrice: "5.00",
      normalPrice: "20.00",
      savings: 75,
      store: "Steam",
      link: "https://store.steampowered.com/app/730",
      currency: "EUR"
    }],
    setDealsCache: () => undefined,
    fetchDeals: async () => [],
    readDealPriceHistory: async () => [
      { price: 5, at: new Date("2026-01-01T00:00:00.000Z") },
      { price: 10, at: new Date("2026-02-01T00:00:00.000Z") },
      { price: 12, at: new Date("2026-03-01T00:00:00.000Z") }
    ],
    fetchSteamCurrentPlayers: async () => ({ playerCount: 1000, success: true }),
    fetchGameStatusSummary: async () => ({ state: "online", label: "Online", detail: "OK", checkedAt: new Date(), statusUrl: "" }),
    getGuildSettings: async () => ({ _id: "guild-1", enabledGames: ["cs2"], currency: "EUR" }),
    getCurrencyConfig: () => ({ cc: "RO" }),
    formatPrice: (value: PriceValue) => `${value} EUR`,
    fetchGameDlcs: async () => ({ status: "parse-error" }),
    DEFAULT_CURRENCY: "EUR"
  });
  await overview.handle({
    commandName: "game",
    guild: { id: "guild-1" },
    options: { getString: () => "cs2" }
  }, [game]);
  const payload = edits[0];
  const fields = new Map(listOf(valueAt(payload, "embeds", 0, "fields")).map(field => [valueAt(field, "name"), valueAt(field, "value")]));
  assert.match(requiredText(fields.get("Deal score")), /minim istoric 5/);
  assert.match(requiredText(fields.get("Deal score")), /mediana recenta 10/);
});

test("game overview alege aceeasi oferta ca /deal-score cand istoricul schimba clasamentul", async () => {
  const deals = [
    { id: "gmg", title: "Portal", salePrice: "10.00", normalPrice: "20.00", savings: 52, store: "GreenManGaming", currency: "EUR" },
    { id: "gog", title: "Portal", salePrice: "10.00", normalPrice: "20.00", savings: 50, store: "GOG", currency: "EUR" }
  ];
  const at = (day: number) => new Date(Date.UTC(2026, 0, day));
  const readDealPriceHistory = async (deal: DealInfo) => (deal.id === "gog" ? [10, 18, 20] : [2, 3, 4]).map((price, index) => ({ price, at: at(index + 1) }));
  const game: GameConfig = { key: "portal", name: "Portal", type: "steam", appId: "400" };
  const edits: unknown[] = [];
  const shared = {
    logger: () => undefined,
    enforceCooldown: async () => true,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => { edits.push(payload); return payload; },
    getDealsCacheData: () => deals,
    setDealsCache: () => undefined,
    fetchDeals: async () => deals,
    readDealPriceHistory,
    getGuildSettings: async () => ({ _id: "guild-1", currency: "EUR" }),
    formatPrice: (value: PriceValue) => `${value} EUR`,
    DEFAULT_CURRENCY: "EUR",
    MessageFlags: { Ephemeral: 64 }
  };
  const interaction = { guild: { id: "guild-1" }, options: { getString: () => "Portal" } };
  await dealScoreHandler.createDealScoreInteractionHandler({ recordDealPriceSnapshots: async () => 0, ...shared, startCommandLog: () => () => undefined })
    .handleDealScore({ ...interaction, commandName: "deal-score" });
  await overviewHandler.createGameOverviewHandler({
    recordDealPriceSnapshots: async () => 0,
    ...shared,
    findGameAndSuggestion: () => ({ game, suggestion: null }),
    executeFetchWithCircuitBreaker: async () => ({ game, latest: null, error: null }),
    fetchSteamCurrentPlayers: async () => ({ playerCount: 1, success: true }),
    fetchGameStatusSummary: async () => ({ state: "online", label: "Online", detail: "OK", checkedAt: at(1), statusUrl: "" }),
    getCurrencyConfig: () => ({ cc: "RO" }),
    fetchGameDlcs: async () => ({ status: "parse-error" })
  }).handle({ ...interaction, commandName: "game" }, [game]);

  assert.match(requiredText(valueAt(edits[0], "embeds", 0, "description")), /Magazin: \*\*GOG\*\*/);
  const overviewDeal = listOf(valueAt(edits[1], "embeds", 0, "fields")).find(field => valueAt(field, "name") === "Cea mai buna oferta");
  assert.match(requiredText(valueAt(overviewDeal, "value")), /la GOG/);
});
