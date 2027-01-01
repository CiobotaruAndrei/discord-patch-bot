import test from "node:test";
import assert from "node:assert/strict";
import { connectMongoWithRetry, hydrateStartupCaches } from "../../app/appRuntime.js";
import type { DealInfo, FetchResult } from "../../sources/sourceTypes.js";
import { errorMessage } from "../../shared/errors.js";

test("composition root transmite configuratia Mongo catre faza de conectare", async () => {
  const calls: Array<{ uri: string; maxPoolSize?: number }> = [];
  await connectMongoWithRetry({
    mongoose: { connect: async (uri, options) => { calls.push({ uri, maxPoolSize: options?.maxPoolSize }); return undefined; } },
    errorMessage: error => errorMessage(error),
    mongo: { logger: () => undefined, env: { MONGO_URI: "mongodb://runtime", MONGO_MAX_POOL_SIZE: 17 } }
  });
  assert.deepEqual(calls, [{ uri: "mongodb://runtime", maxPoolSize: 17 }]);
});

test("composition root hidrateaza numai snapshot-urile proaspete prin contractele injectate", async () => {
  const now = Date.now();
  const updates: FetchResult[] = [];
  const deals: DealInfo[] = [];
  const hydratedUpdates: Array<FetchResult[] | null> = [];
  const hydratedDeals: Array<{ currency: string; payload: DealInfo[] }> = [];
  await hydrateStartupCaches({
    games: [],
    commands: {
      setUpdatesCache: payload => { hydratedUpdates.push(payload); },
      setDealsCache: (currency, payload) => { hydratedDeals.push({ currency, payload }); }
    },
    mongo: {
      logger: () => undefined,
      loadFetchSnapshot: async () => ({ payload: updates, fetchedAt: new Date(now - 1000) }),
      loadDealsFetchSnapshots: async () => [
        { currency: "EUR", payload: deals, fetchedAt: new Date(now - 1000) },
        { currency: "USD", payload: deals, fetchedAt: new Date(now - 60 * 60 * 1000) }
      ]
    }
  });
  assert.deepEqual(hydratedUpdates, [updates]);
  assert.deepEqual(hydratedDeals, [{ currency: "EUR", payload: deals }]);
});

test("pornirea nu pune in cache intrari de update cu forma gresita din baza de date", async () => {
  const hydrated: Array<FetchResult[] | null> = [];
  const valid = { game: { key: "cs2", name: "CS2" }, latest: null, error: null };
  await hydrateStartupCaches({
    games: [],
    commands: { setUpdatesCache: payload => { hydrated.push(payload); }, setDealsCache: () => { throw new Error("un snapshot complet stricat nu goleste cache-ul"); } },
    mongo: {
      logger: () => undefined,
      loadFetchSnapshot: async () => ({ payload: [valid, { game: null }, "text"], fetchedAt: new Date() }),
      loadDealsFetchSnapshots: async () => [{ currency: "USD", payload: [{ title: "stricat" }], fetchedAt: new Date() }]
    }
  });
  assert.deepEqual(hydrated, [[valid]]);
});

test("un snapshot care acopera doar jocurile urmarite nu devine cache pentru toate jocurile", async () => {
  const hydrated: Array<FetchResult[] | null> = [];
  const cs2 = { game: { key: "cs2", name: "CS2" }, latest: null, error: null };
  const hydrate = (games: Array<{ key: string }>) => hydrateStartupCaches({
    games,
    commands: { setUpdatesCache: payload => { hydrated.push(payload); }, setDealsCache: () => undefined },
    mongo: {
      logger: () => undefined,
      loadFetchSnapshot: async () => ({ payload: [cs2], fetchedAt: new Date() }),
      loadDealsFetchSnapshots: async () => []
    }
  });
  await hydrate([{ key: "cs2" }, { key: "dota" }]);
  assert.deepEqual(hydrated, []);
  await hydrate([{ key: "cs2" }]);
  assert.deepEqual(hydrated, [[cs2]]);
});
