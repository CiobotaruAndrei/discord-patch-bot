import attachSteam from "../../sources/steam/index.js";
import { moduleContext } from "../moduleContextStub.js";
import test from "node:test";
import assert from "node:assert/strict";
import { requiredText } from "../requiredValues.js";

interface FakeCurrencyConfig { cc: string; symbol: string; placement: "prefix" | "suffix" }
interface FakeHttpResponse { data: unknown }
interface SteamSourceDepsShape {
  logger: (level: string, context: string, message: string, meta?: unknown) => void;
  getCurrencyConfig: (code?: string | null) => FakeCurrencyConfig;
  httpReq: (method: string, url: string, options?: unknown) => Promise<FakeHttpResponse>;
  safeCheerioLoad: (html: unknown) => unknown;
}


type SteamSourceDeps = Parameters<typeof attachSteam.createSteamSource>[0];

function makeDeps(overrides: Partial<SteamSourceDepsShape> = {}): { deps: SteamSourceDeps; calls: string[] } {
  const calls: string[] = [];
  const deps: SteamSourceDepsShape = {
    logger: () => undefined,
    getCurrencyConfig: () => ({ cc: "us", symbol: "$", placement: "prefix" }),
    httpReq: async (_method, url) => { calls.push(url); return { data: {} }; },
    safeCheerioLoad: () => { throw new Error("no cheerio in this test"); },
    ...overrides
  };
  return { deps: moduleContext<SteamSourceDeps>({ ...deps }), calls };
}

test("createSteamSource: factory decuplat cu deps explicit tipate (fara target/Object.assign)", () => {
  const { deps } = makeDeps();
  const api = attachSteam.createSteamSource(deps);
  for (const fn of ["findSteamGame", "fetchSteamPriceDetails", "fetchSteamCurrentPlayers", "fetchSteamLatestUpdateSize", "extractOfferEndFromHtml", "extractSteamOfferEndDate"] as const) {
    assert.equal(typeof api[fn], "function", `api expune ${fn}`);
  }
});

test("createSteamSource.fetchSteamLatestUpdateSize foloseste doar dimensiuni publicate explicit", async () => {
  const { deps } = makeDeps({
    httpReq: async () => ({
      data: {
        appnews: {
          newsitems: [
            { title: "Patch notes", contents: "The update download size is 2.4 GB.", date: 1782900000, url: "https://store.steampowered.com/news/app/10/view/1" }
          ]
        }
      }
    })
  });
  const result = await attachSteam.createSteamSource(deps).fetchSteamLatestUpdateSize(10);
  assert.equal(result.size, "2.4 GB");
  assert.equal(result.title, "Patch notes");

  const absent = makeDeps({
    httpReq: async () => ({ data: { appnews: { newsitems: [{ title: "Patch notes", contents: "Many fixes and improvements." }] } } })
  });
  assert.equal((await attachSteam.createSteamSource(absent.deps).fetchSteamLatestUpdateSize(10)).size, null);
});

const TRACKED_GAMES = [
  { key: "cs2", name: "Counter-Strike 2", type: "steam", appId: "730", aliases: ["csgo"] },
  { key: "minecraft", name: "Minecraft", type: "minecraft" }
] as const;

test("createSteamSource.findSteamGame cauta pe Steam doar jocurile pe care botul nu le stie", async () => {
  const searched: string[] = [];
  const { deps } = makeDeps({ httpReq: async (_method, url) => {
    searched.push(new URL(url).searchParams.get("term") ?? "");
    return { data: { items: [{ id: 1, name: "Half-Life 2", type: "app" }, { id: 2, name: "Half-Life", type: "app" }] } };
  } });
  const steam = attachSteam.createSteamSource(deps);
  assert.deepEqual(await steam.findSteamGame(TRACKED_GAMES, "csgo"), { id: "730", name: "Counter-Strike 2" });
  assert.equal(await steam.findSteamGame(TRACKED_GAMES, "minecraft"), null, "un joc urmarit care nu se vinde pe Steam nu e inlocuit cu altul");
  assert.deepEqual(await steam.findSteamGame(TRACKED_GAMES, "half-life"), { id: "2", name: "Half-Life" });
  assert.deepEqual(searched, ["half-life"]);
});

test("createSteamSource.findSteamGame spune ca nu exista jocul cand Steam raspunde fara rezultate", async () => {
  const { deps } = makeDeps({ httpReq: async () => ({ data: {} }) });
  assert.equal(await attachSteam.createSteamSource(deps).findSteamGame([], "x"), null);
});

test("createSteamSource.fetchSteamCurrentPlayers: un numar de jucatori care lipseste nu devine zero jucatori", async () => {
  for (const player_count of [null, undefined, ""]) {
    const { deps } = makeDeps({ httpReq: async () => ({ data: { response: { player_count, result: 1 } } }) });
    assert.equal((await attachSteam.createSteamSource(deps).fetchSteamCurrentPlayers("730")).success, false);
  }
});

test("createSteamSource.fetchSteamCurrentPlayers citeste player_count din Steam", async () => {
  const { deps, calls } = makeDeps({
    httpReq: async (_m, url) => { calls.push(url); return { data: { response: { player_count: 12345, result: 1 } } }; }
  });
  const api = attachSteam.createSteamSource(deps);

  const result = await api.fetchSteamCurrentPlayers(730);

  assert.deepEqual(result, { appId: "730", playerCount: 12345, success: true });
  assert.ok(calls.some(u => u.includes("GetNumberOfCurrentPlayers") && u.includes("appid=730")));
});

test("createSteamSource.extractSteamOfferEndDate citeste pagina prin httpReq si parseaza", async () => {
  const { deps, calls } = makeDeps({
    httpReq: async (_m, url) => { calls.push(url); return { data: "<div class=\"game_area_purchase\">Offer ends 30 Dec</div>" }; },
    safeCheerioLoad: () => { throw new Error("force raw fallback"); }
  });
  const api = attachSteam.createSteamSource(deps);
  const end = await api.extractSteamOfferEndDate(730, "EUR");
  assert.match(requiredText(end), /30 Dec/, "extrage data din fallback-ul raw");
  assert.ok(calls.some(u => u.includes("/app/730")), "a cerut pagina app-ului prin deps.httpReq");
});
