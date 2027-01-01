import test from "node:test";
import assert from "node:assert/strict";

import analyticsModule from "../../features/player-count/commands/playerCountAnalyticsHandler.js";
import { createPlayerCountQueryService } from "../../features/player-count/playerCountQueryService.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { PlayerCountEndpoints, PlayerCountHistoryLeanDoc } from "../../features/player-count/playerCountTypes.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

type AnalyticsDeps = Parameters<typeof analyticsModule.createPlayerCountAnalyticsHandler>[0];

function point(appId: string, playerCount: number, iso: string) {
  return { appId, gameKey: appId, playerCount, fetchedAt: new Date(iso) };
}

function analyticsDeps(endpoints: Map<string, PlayerCountEndpoints>, edits: unknown[], requested: string[][]): AnalyticsDeps {
  return {
    enforceCooldown: async () => true,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { edits.push(payload); return payload; },
    findGameAndSuggestion: () => ({ game: null, suggestion: null }),
    readPlayerCountHistory: async () => { throw new Error("gainers nu mai incarca tot istoricul"); },
    readPlayerCountEndpoints: async appIds => { requested.push(appIds.map(String)); return endpoints; },
    readPlayerCountRecords: async () => new Map(),
    readPlayerCountSnapshots: async () => new Map(),
    fetchSteamCurrentPlayers: async () => ({ playerCount: 0, success: false }),
    getGuildSettings: async () => null,
  };
}

function gainersInteraction() {
  return {
    commandName: "player-count",
    guild: { id: "g1" },
    options: {
      getSubcommand: () => "gainers",
      getString: (name: string) => (name === "period" ? "7d" : null)
    }
  };
}

function descriptionOf(payload: unknown): string {
  if (typeof payload !== "object" || payload === null) return "";
  const embeds: unknown = Reflect.get(payload, "embeds");
  if (!Array.isArray(embeds)) return "";
  const first: unknown = embeds[0];
  if (typeof first !== "object" || first === null) return "";
  const description: unknown = Reflect.get(first, "description");
  return typeof description === "string" ? description : "";
}

test("gainers citeste doar capetele intervalului si ordoneaza dupa cresterea numerica", async () => {
  const games: GameConfig[] = [
    { key: "a", name: "Alpha", appId: "1" },
    { key: "b", name: "Beta", appId: "2" },
    { key: "c", name: "Gamma", appId: "3" },
    { key: "a2", name: "Alpha Duplicat", appId: "1" },
    { key: "n", name: "Fara appId" }
  ];
  const endpoints = new Map<string, PlayerCountEndpoints>([
    ["1", { first: point("1", 1000, "2026-12-15T00:00:00Z"), last: point("1", 1500, "2026-12-22T00:00:00Z") }],
    ["2", { first: point("2", 100, "2026-12-15T00:00:00Z"), last: point("2", 900, "2026-12-22T00:00:00Z") }],
    ["3", { first: point("3", 500, "2026-12-15T00:00:00Z"), last: point("3", 400, "2026-12-22T00:00:00Z") }]
  ]);
  const edits: unknown[] = [];
  const requested: string[][] = [];
  const handler = analyticsModule.createPlayerCountAnalyticsHandler(analyticsDeps(endpoints, edits, requested));
  await handler.handle(gainersInteraction(), games);

  assert.deepEqual(requested, [["1", "2", "3", "1"]], "doar jocurile cu appId ajung la interogare");
  const lines = descriptionOf(edits[0]).split("\n");
  assert.equal(lines.length, 2, "scaderile sunt excluse, iar acelasi appId apare o singura data");
  assert.match(itemAt(lines, 0), /^1\. \*\*Beta\*\*: 100 → 900 \| \*\*\+800\*\* \(800\.0%\)/);
  assert.match(itemAt(lines, 1), /^2\. \*\*Alpha\*\*: 1,000 → 1,500 \| \*\*\+500\*\*/);
});

test("capetele intervalului vin din doua citiri ordonate cu limit 1, nu din tot istoricul", async () => {
  const queries: Array<{ filter: Record<string, unknown>; direction: number; limit: number | null }> = [];
  const docs: Record<string, PlayerCountHistoryLeanDoc[]> = {
    "7": [
      { appId: "7", gameKey: "seven", playerCount: 10, fetchedAt: new Date("2026-12-20T00:00:00Z") },
      { appId: "7", gameKey: "seven", playerCount: 30, fetchedAt: new Date("2026-12-21T00:00:00Z") },
      { appId: "7", gameKey: "seven", playerCount: 70, fetchedAt: new Date("2026-12-22T00:00:00Z") }
    ],
    "8": [{ appId: "8", gameKey: "eight", playerCount: 5, fetchedAt: new Date("2026-12-22T00:00:00Z") }]
  };
  const service = createPlayerCountQueryService({
    PlayerCountSnapshotModel: { find: () => ({ lean: async () => [] }), updateOne: async () => undefined },
    PlayerCountRecordModel: {
      findById: () => ({ lean: async () => null }),
      find: () => ({ lean: async () => [] }),
      updateOne: async () => undefined
    },
    PlayerCountHistoryModel: {
      create: async doc => doc,
      find: filter => ({
        sort: spec => {
          const direction = spec.fetchedAt ?? 1;
          const ordered = [...(docs[requiredText(filter.appId)] ?? [])].sort((left, right) =>
            direction * (new Date(left.fetchedAt ?? 0).getTime() - new Date(right.fetchedAt ?? 0).getTime()));
          return {
            lean: async () => { queries.push({ filter, direction, limit: null }); return ordered; },
            limit: count => ({ lean: async () => { queries.push({ filter, direction, limit: count }); return ordered.slice(0, count); } })
          };
        }
      })
    }
  });

  const endpoints = await service.readPlayerCountEndpoints(["7", "8", "7", ""], new Date("2026-12-01T00:00:00Z"));
  assert.deepEqual([...endpoints.keys()], ["7"], "un singur punct nu formeaza un interval");
  assert.equal(endpoints.get("7")?.first.playerCount, 10);
  assert.equal(endpoints.get("7")?.last.playerCount, 70);
  assert.equal(queries.length, 4, "doua citiri per appId unic");
  assert.ok(queries.every(query => query.limit === 1), "nicio citire nu aduce tot istoricul");
  assert.deepEqual(queries.map(query => query.direction).sort(), [-1, -1, 1, 1]);
});
