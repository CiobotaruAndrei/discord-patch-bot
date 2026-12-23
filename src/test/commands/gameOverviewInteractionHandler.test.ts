import test from "node:test";
import { listOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import assert from "node:assert/strict";
import overviewHandler from "../../features/command-handlers/gameOverviewInteractionHandler.js";
import type { PriceValue } from "../../types.js";
import type { GameConfig } from "../../config/configTypes.js";

test("game overview pastreaza rezultatele utile cand sursele independente esueaza", async () => {
  const edits: unknown[] = [];
  const game: GameConfig = { key: "cs2", name: "Counter-Strike 2", type: "steam", appId: "730" };
  const overview = overviewHandler.createGameOverviewHandler({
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
    httpReq: async () => { throw new Error("store offline"); },
    safeCheerioLoad: () => { throw new Error("nu trebuie apelat"); },
    DEFAULT_CURRENCY: "EUR",
    MessageFlags: { Ephemeral: 64 }
  });
  await overview.handle({
    commandName: "game",
    guild: { id: "guild-1" },
    options: { getString: () => "cs2" }
  }, [game]);
  const payload = edits[0];
  const fields = new Map(listOf(valueAt(payload, "embeds", 0, "fields")).map(field => [valueAt(field, "name"), valueAt(field, "value")]));
  assert.match(String(fields.get("Ultimul update")), /Patch 2.0/);
  assert.match(String(fields.get("Server status")), /Online/);
  assert.match(String(fields.get("Cea mai buna oferta")), /Magazinele nu raspund acum/);
  assert.match(String(fields.get("DLC-uri recente")), /Pagina Steam nu a putut fi citita/);
  assert.match(String(fields.get("Player count")), /indisponibil/i);
  assert.equal(listOf(valueAt(payload, "embeds", 0, "fields")).length, 7);
});

test("game overview foloseste istoricul de preturi pentru Deal score cand exista snapshot-uri", async () => {
  const edits: unknown[] = [];
  const game: GameConfig = { key: "cs2", name: "Counter-Strike 2", type: "steam", appId: "730" };
  const overview = overviewHandler.createGameOverviewHandler({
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
    httpReq: async () => ({ data: "" }),
    safeCheerioLoad: () => { throw new Error("fara html"); },
    DEFAULT_CURRENCY: "EUR",
    MessageFlags: { Ephemeral: 64 }
  });
  await overview.handle({
    commandName: "game",
    guild: { id: "guild-1" },
    options: { getString: () => "cs2" }
  }, [game]);
  const payload = edits[0];
  const fields = new Map(listOf(valueAt(payload, "embeds", 0, "fields")).map(field => [valueAt(field, "name"), valueAt(field, "value")]));
  assert.match(String(fields.get("Deal score")), /minim istoric 5/);
  assert.match(String(fields.get("Deal score")), /mediana recenta 10/);
});
