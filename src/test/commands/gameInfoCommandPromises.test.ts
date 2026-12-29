import test from "node:test";
import assert from "node:assert/strict";
import * as cheerio from "cheerio";

import analyticsModule from "../../features/player-count/commands/playerCountAnalyticsHandler.js";
import statusHandler from "../../features/bot-status/commands/statusInteractionHandler.js";
import { buildCrossplayEmbed, buildReviewTrendEmbed } from "../../features/game-info/commands/comparisonEmbeds.js";
import { buildSystemRequirementsEmbed } from "../../features/game-info/commands/steamMetadataEmbeds.js";
import { createGameStatusEmbeds } from "../../features/command-presentation/gameStatusEmbeds.js";
import { listOf } from "../../shared/unknownValues.js";
import { moduleContext } from "../moduleContextStub.js";
import { valueAt } from "../recordedValuePath.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { GameStatusEmbedsDeps } from "../../features/command-presentation/gameStatusEmbeds.js";
import type { PlayerCountHistoryPoint } from "../../features/player-count/playerCountTypes.js";

type AnalyticsDeps = Parameters<typeof analyticsModule.createPlayerCountAnalyticsHandler>[0];
type StatusDeps = Parameters<typeof statusHandler.createStatusInteractionHandler>[0];

const HOUR = 60 * 60_000;
const CS2: GameConfig = { key: "cs2", name: "Counter-Strike 2", appId: "730" };

function point(playerCount: number, fetchedAt: Date): PlayerCountHistoryPoint {
  return { appId: "730", gameKey: "cs2", playerCount, fetchedAt };
}

async function runAnalytics(subcommand: string, overrides: Partial<AnalyticsDeps>, period: string | null = null): Promise<unknown> {
  const edits: unknown[] = [];
  const handler = analyticsModule.createPlayerCountAnalyticsHandler(moduleContext<AnalyticsDeps>({
    enforceCooldown: async () => true,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => { edits.push(payload); return payload; },
    findGameAndSuggestion: () => ({ game: CS2, suggestion: null }),
    getGuildSettings: async () => null,
    ...overrides
  }));
  await handler.handle({
    commandName: "player-count",
    guild: { id: "g1" },
    options: { getSubcommand: () => subcommand, getString: (name: string) => (name === "period" ? period : "cs2") }
  }, [CS2]);
  return valueAt(edits, 0, "embeds", 0);
}

function fieldValues(embed: unknown): Record<string, string> {
  return Object.fromEntries(listOf(valueAt(embed, "fields")).map(field => [String(valueAt(field, "name")), String(valueAt(field, "value"))]));
}

test("starea serverului este online, in mentenanta, degradata sau necunoscuta", async () => {
  let indicator = "none";
  const embeds = createGameStatusEmbeds(moduleContext<GameStatusEmbedsDeps>({
    logger: () => undefined,
    httpReq: async () => {
      if (indicator === "cazut") throw new Error("HTTP 503");
      return { data: { status: { indicator, description: "detaliu" } } };
    }
  }));
  const labels: string[] = [];
  for (const value of ["none", "maintenance", "major", "cazut"]) {
    indicator = value;
    labels.push((await embeds.fetchGameStatusSummary({ key: "fortnite", name: "Fortnite", type: "epic_games" })).label);
  }
  assert.deepEqual(labels, ["Online", "In mentenanta", "Degradat", "Necunoscut"]);
});

test("/status watchlist pagineaza cand sunt mai mult de 10 jocuri compatibile", async () => {
  const games = Array.from({ length: 12 }, (_, index): GameConfig => ({ key: `g${index}`, name: `Joc ${index}`, type: "epic_games" }));
  const pages: string[] = [];
  const handler = statusHandler.createStatusInteractionHandler(moduleContext<StatusDeps>({
    enforceCooldown: async () => true,
    startCommandLog: () => () => undefined,
    safeDefer: async () => undefined,
    safeEdit: async () => ({}),
    fetchGameStatusSummary: async () => ({ state: "online", label: "Online", detail: "", checkedAt: new Date(), statusUrl: "" }),
    handlePagination: async (_message: unknown, _user: string, _prefix: string, items: unknown[], size: number, render: (page: number, total: number) => unknown[]) => {
      const total = Math.ceil(items.length / size);
      for (let page = 0; page < total; page += 1) pages.push(String(valueAt(render(page, total), 0, "description")));
    }
  }));
  await handler.handleStatusInteraction({
    commandName: "status", guild: { id: "g1" }, user: { id: "u1" },
    options: { getSubcommand: () => "watchlist", getString: () => null },
    reply: async () => undefined
  }, games);

  assert.equal(pages.length, 2);
  assert.match(pages[0], /Joc 9\b/);
  assert.match(pages[1], /Joc 11\b/);
});

test("/review-trend arata procentul pozitiv, numarul de review-uri si interpretarea", () => {
  const state = (qualityPercent: number) =>
    fieldValues(buildReviewTrendEmbed("q", 1, { name: "Joc" }, { success: true, qualityPercent, totalReviews: 1234 }))["Stare curenta"];
  assert.match(state(90), /90% pozitiv din 1234 review-uri \(foarte pozitiv\)/);
  assert.match(state(72), /\(pozitiv\)/);
  assert.match(state(55), /\(mixt\)/);
  assert.match(state(20), /\(negativ\)/);
});

test("/game crossplay spune explicit cand sursa nu confirma crossplay sau cross-save", () => {
  const fields = fieldValues(buildCrossplayEmbed("q", 1, { name: "Joc", categories: [] }));
  assert.match(fields.Crossplay, /^Nedetectat/);
  assert.match(fields["Cross-save/progression"], /^Nedetectat/);
});

test("/system requirements arata cerintele minime si recomandate din Steam", () => {
  const fields = fieldValues(buildSystemRequirementsEmbed("q", 1, {
    name: "Joc",
    pc_requirements: { minimum: "<p>Memory: 8 GB RAM</p>", recommended: "<p>Memory: 16 GB RAM</p>" }
  }, html => cheerio.load(String(html || ""))));
  assert.match(fields.Minim, /8 GB RAM/);
  assert.match(fields.Recomandat, /16 GB RAM/);
});

test("/player-count trend arata minimul, varful, media, valoarea recenta si graficul pentru fiecare perioada", async () => {
  for (const [period, hours] of [["24h", 24], ["7d", 7 * 24], ["30d", 30 * 24]] as const) {
    let since = 0;
    const now = Date.now();
    const embed = await runAnalytics("trend", {
      readPlayerCountHistory: async (_appIds, from) => {
        since = from.getTime();
        return [point(100, new Date(now - 3 * HOUR)), point(400, new Date(now - 2 * HOUR)), point(250, new Date(now - HOUR))];
      }
    }, period);
    const fields = fieldValues(embed);
    assert.ok(Math.abs(now - hours * HOUR - since) < 5_000, `perioada ${period} citeste exact fereastra ei`);
    assert.equal(fields.Minim, "100");
    assert.match(fields[`Varf (peak ${period})`], /^400 /);
    assert.equal(fields.Medie, "250");
    assert.equal(fields["Cea mai recenta"], "250");
    assert.match(String(valueAt(embed, "description")), /▁█/);
  }
});

test("/player-count milestone arata recordul, data lui, valoarea curenta si diferenta", async () => {
  const reachedAt = new Date("2026-12-01T00:00:00Z");
  const embed = await runAnalytics("milestone", {
    readPlayerCountRecords: async () => new Map([["730", { appId: "730", gameKey: "cs2", playerCount: 5000, reachedAt }]]),
    readPlayerCountSnapshots: async () => new Map([["730", point(4200, new Date())]])
  });
  const description = String(valueAt(embed, "description"));
  assert.match(description, /Record istoric: \*\*5,000\*\*/);
  assert.match(description, new RegExp(`Atins la: <t:${reachedAt.getTime() / 1000}:F>`));
  assert.match(description, /Curent: \*\*4,200\*\*/);
  assert.match(description, /Diferenta fata de record: \*\*-800\*\*/);

  const stale = {
    readPlayerCountRecords: async () => new Map([["730", { appId: "730", gameKey: "cs2", playerCount: 5000, reachedAt }]]),
    readPlayerCountSnapshots: async () => new Map([["730", point(4200, new Date(Date.now() - 24 * HOUR))]])
  };
  const live = await runAnalytics("milestone", { ...stale, fetchSteamCurrentPlayers: async () => ({ playerCount: 3100, success: true }) });
  assert.match(String(valueAt(live, "description")), /Curent: \*\*3,100\*\*/, "o masuratoare veche nu este prezentata drept valoarea curenta");
  const offline = await runAnalytics("milestone", { ...stale, fetchSteamCurrentPlayers: async () => { throw new Error("timeout"); } });
  assert.match(String(valueAt(offline, "description")), /Curent: \*\*4,200\*\*/, "fara Steam ramane ultima masuratoare");
});

test("/player-count peak-time alege ziua si ora cu cea mai mare medie, in UTC", async () => {
  const monday = Date.parse("2026-12-14T00:00:00Z");
  const saturday = Date.parse("2026-12-19T00:00:00Z");
  const points = [
    point(100, new Date(monday + 9 * HOUR)), point(200, new Date(monday + 9.5 * HOUR)), point(1500, new Date(monday + 20 * HOUR)),
    point(900, new Date(saturday + 20 * HOUR)), point(1100, new Date(saturday + 20.5 * HOUR)), point(100, new Date(monday + 20.5 * HOUR))
  ];
  const embed = await runAnalytics("peak-time", { readPlayerCountHistory: async () => points }, "7d");
  const description = String(valueAt(embed, "description"));
  assert.match(description, /Fus orar: \*\*UTC\*\*/);
  assert.match(description, /interval: \*\*s[aâ]mb[aă]t[aă], 20:00-21:00\*\*/i, "conteaza media intervalului, nu un varf izolat de luni");
  assert.match(description, /Media: \*\*1,000\*\*/);
  assert.match(String(valueAt(embed, "fields", 0, "value")), /luni, 20:00-21:00: 800 medie/i);
});

test("statusul Roblox este citit din pagina lui oficiala, inclusiv mentenanta si problemele", async () => {
  const labels: string[] = [];
  const urls: string[] = [];
  for (const code of [100, 200, 300, 500, undefined]) {
    const embeds = createGameStatusEmbeds(moduleContext<GameStatusEmbedsDeps>({
      COLORS: {},
      logger: () => undefined,
      httpReq: async (_method: string, url: string) => {
        urls.push(url);
        return { data: { result: { status_overall: { status: "stare", status_code: code } } } };
      }
    }));
    labels.push((await embeds.fetchGameStatusSummary({ key: "roblox", name: "Roblox", type: "roblox" })).label);
  }
  assert.deepEqual(labels, ["Online", "In mentenanta", "Degradat", "Degradat", "Necunoscut"]);
  const statusUrl = new URL(urls[0]);
  assert.equal(statusUrl.hostname, "4277980205320394.hostedstatus.com");
  assert.ok(statusUrl.pathname.startsWith("/1.0/status/"));
});
