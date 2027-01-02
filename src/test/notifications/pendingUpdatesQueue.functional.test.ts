import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPendingUpdatesQueue,
  type BuildPendingUpdatesQueueDeps,
  type BuildPendingUpdatesQueueInput
} from "../../features/update-notifications/pendingUpdatesQueue.js";
import { toEntries } from "../../domain/deals/filtersCore.js";
import { normalizePendingUpdateArray } from "../../features/notification-cycle/pendingQueueNormalization.js";
import { normalizedUpdate } from "../notificationServiceTestKit.js";

function makeDeps(overrides: Partial<BuildPendingUpdatesQueueDeps> = {}): BuildPendingUpdatesQueueDeps {
  return {
    normalizePendingUpdateArray,
    toEntries,
    PENDING_UPDATE_MAX_AGE_MS: 86_400_000,
    PENDING_UPDATE_MAX_ATTEMPTS: 5,
    PENDING_UPDATES_PER_GAME_LIMIT: 10,
    ...overrides
  };
}

function runQueue(input: BuildPendingUpdatesQueueInput, deps: BuildPendingUpdatesQueueDeps = makeDeps()) {
  return buildPendingUpdatesQueue(deps, input);
}

test("buildPendingUpdatesQueue indexeaza latestResults dupa game.key", () => {
  const result = runQueue({
    guild: { _id: "g", pendingUpdates: {} },
    latestResults: [
      { game: { key: "cs2", name: "CS2" }, latest: normalizedUpdate({ id: "u1" }), error: null },
      { game: { key: "fortnite", name: "Fortnite" }, latest: normalizedUpdate({ id: "u2" }), error: null }
    ]
  });
  assert.equal(result.resultByGameKey.size, 2);
  assert.equal(result.resultByGameKey.get("cs2")?.latest?.id, "u1");
});

test("buildPendingUpdatesQueue scoate pendingUpdates expirate dupa MAX_AGE_MS", () => {
  const now = Date.now();
  const oldDate = new Date(now - 100_000_000);
  const result = runQueue(
    {
      guild: {
        _id: "g", pendingUpdates: {
          cs2: [{ id: "u-old", createdAt: oldDate, attempts: 0 }]
        }
      },
      latestResults: [],
      now
    },
    makeDeps({ PENDING_UPDATE_MAX_AGE_MS: 86_400_000 })
  );
  assert.equal(result.pendingByGame.has("cs2"), false, "intrarea expirata e scoasa");
});

test("buildPendingUpdatesQueue scoate pendingUpdates cu attempts >= MAX_ATTEMPTS", () => {
  const result = runQueue(
    {
      guild: {
        _id: "g",
        pendingUpdates: {
          cs2: [
            { id: "u1", createdAt: new Date(), attempts: 3 },
            { id: "u2", createdAt: new Date(), attempts: 1 }
          ]
        }
      },
      latestResults: []
    },
    makeDeps({ PENDING_UPDATE_MAX_ATTEMPTS: 3 })
  );
  const queue = result.pendingByGame.get("cs2");
  assert.equal(queue?.length, 1);
  assert.equal(queue?.[0]?.id, "u2");
});

test("buildPendingUpdatesQueue limiteaza queue per game la PENDING_UPDATES_PER_GAME_LIMIT", () => {
  const items = Array.from({ length: 15 }, (_, i) => ({ id: `u${i}`, createdAt: new Date(), attempts: 0 }));
  const result = runQueue(
    {
      guild: { _id: "g", pendingUpdates: { cs2: items } },
      latestResults: []
    },
    makeDeps({ PENDING_UPDATES_PER_GAME_LIMIT: 5 })
  );
  const queue = result.pendingByGame.get("cs2");
  assert.equal(queue?.length, 5, "doar ultimele 5 trebuie pastrate");

  assert.equal(queue?.[0]?.id, "u10");
});

test("buildPendingUpdatesQueue adauga update-uri noi din latestResults", () => {
  const result = runQueue({
    guild: { _id: "g", pendingUpdates: {} },
    latestResults: [
      { game: { key: "cs2", name: "CS2" }, latest: normalizedUpdate({ id: "u-fresh" }), error: null }
    ]
  });
  const queue = result.pendingByGame.get("cs2");
  assert.equal(queue?.length, 1);
  assert.equal(queue?.[0]?.id, "u-fresh");
});

test("buildPendingUpdatesQueue NU adauga update-uri deja in queue (dedupe)", () => {
  const result = runQueue({
    guild: {
      _id: "g",
      pendingUpdates: { cs2: [{ id: "u1", createdAt: new Date(), attempts: 0 }] }
    },
    latestResults: [
      { game: { key: "cs2", name: "CS2" }, latest: normalizedUpdate({ id: "u1" }), error: null }
    ]
  });
  const queue = result.pendingByGame.get("cs2");
  assert.equal(queue?.length, 1, "fara duplicate");
});

test("buildPendingUpdatesQueue respecta enabledGames filter — drops out-of-filter pending si latest", () => {
  const result = runQueue({
    guild: {
      _id: "g",
      pendingUpdates: {
        cs2: [{ id: "u1", createdAt: new Date(), attempts: 0 }],
        fortnite: [{ id: "u2", createdAt: new Date(), attempts: 0 }]
      },
      enabledGames: ["cs2"]
    },
    latestResults: [
      { game: { key: "cs2", name: "CS2" }, latest: normalizedUpdate({ id: "u-cs2-new" }), error: null },
      { game: { key: "fortnite", name: "Fortnite" }, latest: normalizedUpdate({ id: "u-fn-new" }), error: null }
    ]
  });
  assert.equal(result.pendingByGame.has("cs2"), true);
  assert.equal(result.pendingByGame.has("fortnite"), false, "fortnite filtered out");
  assert.equal(result.enabledSet?.has("cs2"), true);
  assert.equal(result.enabledSet?.has("fortnite"), false);
});

test("buildPendingUpdatesQueue cu enabledGames gol = no filter (enabledSet === null)", () => {
  const result = runQueue({
    guild: { _id: "g", pendingUpdates: {}, enabledGames: [] },
    latestResults: [
      { game: { key: "cs2", name: "CS2" }, latest: normalizedUpdate({ id: "u-cs2" }), error: null },
      { game: { key: "fortnite", name: "Fortnite" }, latest: normalizedUpdate({ id: "u-fn" }), error: null }
    ]
  });
  assert.equal(result.enabledSet, null);
  assert.equal(result.pendingByGame.size, 2, "fara filter, ambele jocuri raman");
});

function queuedAfterNewUpdate(waiting: number, item: { heldForDigestAt?: Date }, digestMaxAgeMs: number | null): number {
  const cs2 = Array.from({ length: waiting }, (_unused, index) => ({ ...normalizedUpdate({ id: `vechi-${index}` }), createdAt: new Date(), attempts: 0, ...item }));
  const result = runQueue(
    { guild: { _id: "g", pendingUpdates: { cs2 } }, latestResults: [{ game: { key: "cs2", name: "CS2" }, latest: normalizedUpdate({ id: "nou" }), error: null }] },
    makeDeps({ PENDING_UPDATES_PER_GAME_LIMIT: 5, digestMaxAgeMs })
  );
  return result.pendingByGame.get("cs2")?.length ?? 0;
}

test("rezumatul zilnic pastreaza toate update-urile unui joc, nu doar ultimele cinci", () => {
  assert.equal(queuedAfterNewUpdate(5, {}, 172_800_000), 6);
  assert.equal(queuedAfterNewUpdate(40, {}, 172_800_000), 30);
});

test("update-urile stranse pentru rezumat raman si dupa oprirea lui, iar fara rezumat ramane limita obisnuita", () => {
  assert.equal(queuedAfterNewUpdate(8, { heldForDigestAt: new Date() }, null), 9);
  assert.equal(queuedAfterNewUpdate(5, {}, null), 5);
});

test("in coada intra doar campurile pe care le pastreaza baza de date", () => {
  const { pendingByGame } = runQueue({
    guild: { _id: "g", pendingUpdates: {} },
    latestResults: [{ game: { key: "cs2", name: "CS2" }, latest: normalizedUpdate({ id: "u1", excerpt: "scurt", fullText: "tot textul" }), error: null }]
  });
  const [queued] = pendingByGame.get("cs2") ?? [];
  assert.equal(queued?.excerpt, "scurt");
  assert.equal(Object.hasOwn(queued, "fullText"), false);
});
