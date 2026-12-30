import test from "node:test";
import assert from "node:assert/strict";

process.env.MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/itest-typed-wiring";
process.env.DISCORD_TOKEN = process.env.DISCORD_TOKEN || "test-token";
process.env.DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || "test-client-id";

const sourceRegistry = (await import("../app/runtimeComposition.js")).sourceRegistry;

const SOURCE_REGISTRY_KEYS = [
  "USER_AGENTS", "cleanText", "httpReq", "fetchWithProxy", "dealHash", "fetchGameUpdate",
  "getLatestForAllGames", "executeFetchWithCircuitBreaker", "enrichDealData", "fetchDeals",
  "findSteamGame", "fetchSteamPriceDetails", "fetchSteamCurrentPlayers", "cleanEnrichedCache", "getEnrichedCacheSize", "formatPrice"
];

test("sourceRegistry expune toate cheile contractului tipat, niciuna undefined", () => {
  for (const key of SOURCE_REGISTRY_KEYS) {
    assert.notEqual((sourceRegistry as Record<string, unknown>)[key], undefined, `sourceRegistry.${key} trebuie definit`);
  }
});

test("contextele de wiring expun functii apelabile pentru cheile-functie cheie", () => {
  for (const key of ["cleanText", "httpReq", "fetchDeals", "getLatestForAllGames", "dealHash"]) {
    assert.equal(typeof (sourceRegistry as Record<string, unknown>)[key], "function", `sourceRegistry.${key} e functie`);
  }
});
