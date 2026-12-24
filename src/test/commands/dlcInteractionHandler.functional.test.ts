import test from "node:test";
import { textOf } from "../../shared/unknownValues.js";
import { routeThrough } from "../commandChainTestKit.js";
import assert from "node:assert/strict";
import { load, type CheerioAPI } from "cheerio";
import { cacheGetLRU, cacheSetLRU } from "../../features/command-cache/commandCaches.js";
import { valueAt } from "../recordedValuePath.js";


import dlcHandlerModule from "../../features/command-handlers/dlcInteractionHandler.js";
const dlcHandler = dlcHandlerModule;

function makeDlcInteraction(gameText: string | null = "cs2") {
  const replies: unknown[] = [];
  return {
    interaction: {
      commandName: "dlc",
      guild: { id: "guild-1" },
      user: { id: "user-1" },
      deferred: false,
      replied: false,
      isChatInputCommand: () => true,
      options: { getString: (name: string) => name === "joc" ? gameText : null },
      reply: async (payload: unknown) => { replies.push(payload); return payload; },
      followUp: async (payload: unknown) => { replies.push(payload); return payload; }
    },
    replies
  };
}

function steamPageLoad(markers: { hasAgeGate?: boolean; dlcRows?: Array<{ name: string; price: string; appId?: string }>; hasPurchaseGame?: boolean }): () => CheerioAPI {
  const rows = (markers.dlcRows ?? []).map(row => {
    const appId = row.appId === undefined ? "" : ` data-ds-appid="${row.appId}"`;
    return `<div class="game_area_dlc_row"${appId}><div class="game_area_dlc_name">${row.name}</div><div class="game_area_dlc_price">${row.price}</div></div>`;
  }).join("");
  const ageGate = markers.hasAgeGate ? "<div id=\"agegate_box\"></div>" : "";
  const purchase = markers.hasPurchaseGame ? "<div class=\"game_area_purchase_game\"></div>" : "";
  const html = `<html><body>${ageGate}${purchase}${rows}</body></html>`;
  return () => load(html);
}

type DlcCache = Parameters<typeof dlcHandler.createDlcInteractionHandler>[0]["cache"]["dlc"];

function makeBaseDeps(replies: unknown[], cacheMap: DlcCache) {
  return {
    MessageFlags: { Ephemeral: 64 },
    logger: () => undefined,
    enforceCooldown: async () => true,
    startCommandLog: () => () => undefined,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => { replies.push(payload); return null; },
    getGuildSettings: async () => ({ currency: "USD" }),
    DEFAULT_CURRENCY: "USD",
    searchSteamGameByName: async () => [{ id: "730", name: "Counter-Strike 2", type: "game" }],
    chooseBestSteamMatch: <T>(items: T[]) => items[0] ?? null,
    fetchSteamPriceDetails: async () => ({ header_image: "https://example.test/cs2.jpg" }),
    getCurrencyConfig: () => ({ cc: "US", symbol: "$" }),
    httpReq: async () => ({ data: "<html></html>" }),
    safeCheerioLoad: steamPageLoad({ dlcRows: [{ name: "Operation A", price: "$9.99", appId: "1" }] }),
    cache: { dlc: cacheMap },
    cacheGetLRU,
    cacheSetLRU,
    CACHE_TTL_MS: 60_000,
    DLC_CACHE_MAX_SIZE: 100,
    DLC_ITEMS_PER_PAGE: 10,
    truncate: (s: unknown) => String(s || ""),
    EmbedBuilder: class {
      setColor() { return this; }
      setTitle() { return this; }
      setURL() { return this; }
      setThumbnail() { return this; }
      setDescription() { return this; }
      setFooter() { return this; }
    },
    COLORS: { DLC: 0x9b59b6, ERROR: 0xe74c3c, SUCCESS: 0x57f287, FREE: 0xffd700, INFO: 0x3498db, DARK: 0x2b2d31, POSITIVE: 0x2ecc71 },
    handlePagination: async () => undefined
  };
}

test("dlc handler factory rejects empty gameText before cooldown/defer/Steam call", async () => {
  const { interaction, replies } = makeDlcInteraction(null);
  const cacheMap: DlcCache = new Map();
  const deps = makeBaseDeps(replies, cacheMap);
  let cooldownCalled = false;
  let searchCalled = false;
  deps.enforceCooldown = async () => { cooldownCalled = true; return true; };
  deps.searchSteamGameByName = async () => { searchCalled = true; return []; };
  const handlers = dlcHandler.createDlcInteractionHandler(deps);

  await handlers.handleDlcInteraction(interaction);

  assert.equal(cooldownCalled, false);
  assert.equal(searchCalled, false);
  assert.equal(replies.length, 1);
  assert.match(String(valueAt(replies[0], "content")), /Trebuie sa specifici un joc/);
});

test("dlc handler factory reports not-found when Steam search returns empty", async () => {
  const { interaction, replies } = makeDlcInteraction("starcraf");
  const deps = makeBaseDeps(replies, new Map());
  deps.searchSteamGameByName = async () => [];
  const handlers = dlcHandler.createDlcInteractionHandler(deps);

  await handlers.handleDlcInteraction(interaction);

  assert.match(String(replies[replies.length - 1]), /Nu am gasit niciun rezultat pe Steam/);
});

test("dlc handler factory detects age-gate via cheerio selectors", async () => {
  const { interaction, replies } = makeDlcInteraction("nsfw-game");
  const deps = makeBaseDeps(replies, new Map());
  deps.safeCheerioLoad = steamPageLoad({ hasAgeGate: true });
  const handlers = dlcHandler.createDlcInteractionHandler(deps);

  await handlers.handleDlcInteraction(interaction);

  assert.match(String(replies[replies.length - 1]), /verificare de varsta/);
});

test("dlc handler factory falls back to schema-drift message when no DLC rows AND no purchase block", async () => {

  const { interaction, replies } = makeDlcInteraction("cs2");
  const deps = makeBaseDeps(replies, new Map());
  deps.safeCheerioLoad = steamPageLoad({ dlcRows: [], hasPurchaseGame: false });
  const handlers = dlcHandler.createDlcInteractionHandler(deps);

  await handlers.handleDlcInteraction(interaction);

  assert.match(String(replies[replies.length - 1]), /Structura paginii.*nu a putut fi interpretata/);
});

test("dlc handler factory reports no-DLC when purchase block exists but rows are empty", async () => {
  const { interaction, replies } = makeDlcInteraction("cs2");
  const deps = makeBaseDeps(replies, new Map());
  deps.safeCheerioLoad = steamPageLoad({ dlcRows: [], hasPurchaseGame: true });
  const handlers = dlcHandler.createDlcInteractionHandler(deps);

  await handlers.handleDlcInteraction(interaction);

  assert.match(String(replies[replies.length - 1]), /nu are niciun DLC listat separat/);
});

test("dlc installer intercepts only /dlc and delegates everything else", async () => {
  const { interaction, replies } = makeDlcInteraction("cs2");
  const cacheMap: DlcCache = new Map();
  const deps = makeBaseDeps(replies, cacheMap);
  const delegated: string[] = [];
  const runtime = {
    handleInteraction: routeThrough(dlcHandler.buildCommandHandler(deps), async handled => {
      delegated.push(textOf(valueAt(handled, "commandName")));
      return "delegated";
    })
  };
  await runtime.handleInteraction(interaction, []);
  const result = await runtime.handleInteraction({
    commandName: "status",
    guild: { id: "guild-1" },
    isChatInputCommand: () => true,
    options: { getString: () => null },
    reply: async () => undefined
  }, []);

  assert.deepEqual(delegated, ["status"]);
  assert.equal(result, "delegated");

  assert.match(String(replies[replies.length - 1]), /Am gasit \*\*1\*\* DLC-uri/);
});

test("/dlc spune ca numarul este minim cand pagina Steam isi atinge limita de 200 de DLC-uri", async () => {
  const { interaction, replies } = makeDlcInteraction("cs2");
  const deps = makeBaseDeps(replies, new Map());
  deps.safeCheerioLoad = steamPageLoad({
    dlcRows: Array.from({ length: 200 }, (_value, index) => ({ name: `Pachet ${index}`, price: "$1.00", appId: String(index + 1) }))
  });
  await dlcHandler.createDlcInteractionHandler(deps).handleDlcInteraction(interaction);
  assert.match(String(replies[replies.length - 1]), /Am gasit cel putin \*\*200\*\* DLC-uri/);
});
