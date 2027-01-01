import test from "node:test";
import assert from "node:assert/strict";
import { createDiscountNotificationService } from "../../features/discount-notifications/discountNotificationService.js";
import { makeDiscountDeps, noopDiscordClient } from "../notificationServiceTestKit.js";
import type { DiscountGuild, DiscountDeals } from "../notificationServiceTestKit.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";
import { noneQueued } from "../outboundChannelTestKit.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

test("DiscountService: trimite reduceri noi care nu sunt in seenDiscounts", async () => {
  const { deps, sentPayloads, marked } = makeDiscountDeps();
  const svc = createDiscountNotificationService(deps);
  const guild: DiscountGuild = {
    _id: "guild-1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2,
    pendingDiscounts: [], currency: "USD"
  };
  const deals: DiscountDeals = [{ id: "d1", title: "Game A" }];
  await svc.processGuildDiscounts(noopDiscordClient, guild, deals);
  assert.equal(marked.length, 1, "oferta trimisa ramane marcata");
  assert.equal(sentPayloads.length, 1);
});
test("DiscountService: hash deja vazut (in colectia seen) NU se mai trimite", async () => {
  const { deps, sentPayloads, marked } = makeDiscountDeps({ loadSeenDiscountHashes: async () => ["d1"] });
  const svc = createDiscountNotificationService(deps);
  const guild: DiscountGuild = {
    _id: "guild-1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2,
    pendingDiscounts: [], currency: "USD"
  };
  const deals: DiscountDeals = [{ id: "d1", title: "Already seen" }];
  await svc.processGuildDiscounts(noopDiscordClient, guild, deals);
  assert.equal(marked.length, 0);
  assert.equal(sentPayloads.length, 0);
});

test("DiscountService: cere doar candidatii ciclului la loadSeenDiscountHashes (query marginit, nu tot istoricul)", async () => {
  const candidateCalls: Array<string[] | undefined> = [];
  const { deps } = makeDiscountDeps({
    loadSeenDiscountHashes: async (_gid: string, candidates?: string[]) => { candidateCalls.push(candidates); return []; }
  });
  const svc = createDiscountNotificationService(deps);
  const guild: DiscountGuild = {
    _id: "guild-1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2,
    pendingDiscounts: [{ hash: "p-old", snapshot: { id: "p-old", title: "Pending" }, lastSeenAt: new Date(), attempts: 0 }], currency: "USD"
  };
  await svc.processGuildDiscounts(noopDiscordClient, guild, [{ id: "d1", title: "Game A" }]);
  assert.equal(candidateCalls.length, 1);
  assert.ok(Array.isArray(candidateCalls[0]), "serviciul paseaza lista de candidati, nu mai cere tot istoricul guild-ului");
  assert.ok((candidateCalls[0] as string[]).includes("d1"), "include hash-urile ofertelor curente");
  assert.ok((candidateCalls[0] as string[]).includes("p-old"), "include hash-urile pending-urilor vechi");
});

test("DiscountService: reducerile sunt grupate intr-un singur mesaj cu ping rol o singura data", async () => {
  const { deps, sentPayloads } = makeDiscountDeps();
  const svc = createDiscountNotificationService(deps);
  const guild: DiscountGuild = {
    _id: "guild-1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2,
    pendingDiscounts: [], currency: "USD",
    discountRoleId: "role-99"
  };
  const deals: DiscountDeals = [{ id: "d1" }, { id: "d2" }, { id: "d3" }];
  await svc.processGuildDiscounts(noopDiscordClient, guild, deals);
  assert.equal(sentPayloads.length, 1, "3 reduceri intr-un singur mesaj batch");
  assert.equal((listOf(itemAt(sentPayloads, 0).embeds)).length, 3, "3 embed-uri in mesaj");
  assert.equal(itemAt(sentPayloads, 0).content, "<@&role-99>", "ping rol pe mesajul batch");
});

test("DiscountService: o oferta pe care serverul nu o mai asteapta e sarita fara enrich", async () => {
  let enrichCount = 0;
  const { deps, sentPayloads } = makeDiscountDeps({
    canAnnounceDiscount: async () => false,
    enrichDealData: async (deal: DealInfo) => { enrichCount++; return deal; }
  });
  const svc = createDiscountNotificationService(deps);
  const guild: DiscountGuild = {
    _id: "guild-1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2,
    pendingDiscounts: [], currency: "USD"
  };
  await svc.processGuildDiscounts(noopDiscordClient, guild, [{ id: "d1" }]);
  assert.equal(sentPayloads.length, 0);
  assert.equal(enrichCount, 0, "verificarea ruleaza inainte de cererile catre Steam");
});

test("DiscountService: dealPassesFilters=false sare deal-ul (filter-aware)", async () => {
  const { deps, sentPayloads } = makeDiscountDeps({
    dealPassesFilters: () => false
  });
  const svc = createDiscountNotificationService(deps);
  const guild: DiscountGuild = {
    _id: "guild-1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2,
    pendingDiscounts: [], currency: "USD"
  };
  await svc.processGuildDiscounts(noopDiscordClient, guild, [{ id: "d1" }]);
  assert.equal(sentPayloads.length, 0);
});

test("DiscountService: livrarea care epuizeaza retry-urile intra in dead-letter (document in colectia dedicata)", async () => {
  const channel = { id: "channel-d", alreadyQueued: noneQueued, send: async () => { throw new Error("ECONNRESET"); } };
  const { deps, updateOneCalls, deadLetterDocs } = makeDiscountDeps({
    resolveOutboundChannel: async () => ({ channel, abort: false }),
    PENDING_DISCOUNT_MAX_ATTEMPTS: 1
  });
  const svc = createDiscountNotificationService(deps);
  const guild: DiscountGuild = {
    _id: "guild-1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2,
    pendingDiscounts: [], currency: "USD"
  };
  await svc.processGuildDiscounts(noopDiscordClient, guild, [{ id: "d1", title: "Game A" }]);
  assert.equal(updateOneCalls.length, 1);
  const update = recordOf(itemAt(updateOneCalls, 0).update);
  assert.equal(update.$push, undefined, "scrierea pe guild ramane doar $set, fara $push de dead-letter");
  assert.equal(deadLetterDocs.length, 1, "un deal epuizat -> un document dead-letter in colectia dedicata");
  assert.deepEqual(
    { kind: itemAt(deadLetterDocs, 0).kind, itemId: itemAt(deadLetterDocs, 0).itemId, attempts: itemAt(deadLetterDocs, 0).attempts },
    { kind: "discount", itemId: "d1", attempts: 1 }
  );
});

test("DiscountService: re-baseline la hashVersion invechit seed-uieste hash-urile curente FARA notificari", async () => {
  const seeded: string[][] = [];
  const versions: Array<{ field: string; version: number }> = [];
  const { deps, sentPayloads } = makeDiscountDeps({
    seedSeenDiscounts: async (_g: string, hashes: string[]) => { seeded.push(hashes); },
    setSeenHashVersion: async (_g: string, field: "seenHashVersionUpdates" | "seenHashVersionDiscounts", version: number) => {
      versions.push({ field, version }); return { matchedCount: 1, modifiedCount: 1 };
    }
  });
  const svc = createDiscountNotificationService(deps);
  const guild: DiscountGuild = {
    _id: "guild-stale", discountsSubscribed: true, discountChannelId: "channel-d",
    pendingDiscounts: [], currency: "USD"
  };
  await svc.processGuildDiscounts(noopDiscordClient, guild, [{ id: "d1", title: "A", store: "Steam" }, { id: "d2", title: "B", store: "GOG" }]);
  assert.equal(sentPayloads.length, 0, "re-baseline nu trimite notificari in ciclul curent");
  assert.deepEqual(seeded, [["d1", "d2"]], "seed-uieste toate hash-urile curente");
  assert.deepEqual(versions, [{ field: "seenHashVersionDiscounts", version: 2 }], "marcheaza versiunea curenta de hash");
});

test("DiscountService: fetchDeals esueaza pentru toate monedele fara snapshot -> checkForDiscounts arunca (review #2)", async () => {
  const guild = { _id: "g1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2, pendingDiscounts: [], currency: "USD" };
  const { deps } = makeDiscountDeps({
    GuildModel: { find: () => ({ lean: async () => [guild] }), updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }) },
    fetchDeals: async () => { throw new Error("Epic+Steam cazute"); }
  });
  const svc = createDiscountNotificationService(deps);
  await assert.rejects(
    () => svc.checkForDiscounts(noopDiscordClient),
    /toate cele 1 guild-uri abonate.*Epic\+Steam cazute/,
    "regresie: runConcurrent inghitea erorile per-guild in { errors } iar caller-ul le ignora -> cron sanatos cu reduceri complet cazute"
  );
});

test("DiscountService: esec PARTIAL (o moneda din doua) -> checkForDiscounts NU arunca", async () => {
  const guilds = [
    { _id: "g-usd", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2, pendingDiscounts: [], currency: "USD" },
    { _id: "g-eur", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2, pendingDiscounts: [], currency: "EUR" }
  ];
  const { deps } = makeDiscountDeps({
    GuildModel: { find: () => ({ lean: async () => guilds }), updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }) },
    fetchDeals: async ({ currency }: { currency: string }) => {
      if (currency === "EUR") throw new Error("EUR indisponibil");
      return [{ id: "d1", title: "Game A" }];
    }
  });
  const svc = createDiscountNotificationService(deps);
  await svc.checkForDiscounts(noopDiscordClient);
});

test("DiscountService: alertele de pret folosesc pretul Steam al jocului chiar daca nu e in lista de reduceri", async () => {
  const priceAlert = (appId: string, currency: string) => ({ gameKey: `joc-${appId}`, gameName: `Joc ${appId}`, appId, aliases: [], threshold: 30, currency, triggeredAt: null });
  const base = { discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2, pendingDiscounts: [], currency: "USD" };
  const guilds = [
    { ...base, _id: "g1", priceAlerts: [priceAlert("10", "USD"), priceAlert("20", "EUR")] },
    { ...base, _id: "g2", priceAlerts: [priceAlert("30", "USD")] }
  ];
  const requests: Array<[string, string]> = [];
  const received = new Map<string, unknown>();
  const { deps } = makeDiscountDeps({
    GuildModel: { find: () => ({ lean: async () => guilds }), updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }) },
    fetchDeals: async () => { throw new Error("lista de reduceri indisponibila"); },
    fetchSteamAppPrices: async (appIds, currency) => {
      requests.push([currency, [...appIds].sort().join(",")]);
      return appIds.map(appId => ({ id: `steam_${appId}`, steamAppID: appId, salePrice: "20.00", currency }));
    },
    processGuildPriceAlerts: async (_client, guild, deals, incomplete) => {
      received.set(String(guild._id), { deals: Object.fromEntries([...deals].map(([currency, items]) => [currency, items.length])), incomplete: [...incomplete ?? []] });
    }
  });
  await assert.rejects(() => createDiscountNotificationService(deps).checkForDiscounts(noopDiscordClient), /lista de reduceri indisponibila/);
  assert.deepEqual(requests.sort(), [["EUR", "20"], ["USD", "10,30"]], "o singura cerere pe moneda pentru toate serverele");
  assert.deepEqual(received.get("g1"), { deals: { USD: 2, EUR: 1 }, incomplete: ["USD", "EUR"] });
  assert.deepEqual(received.get("g2"), { deals: { USD: 2 }, incomplete: ["USD"] });
});

test("DiscountService: linia de start asteapta ofertele Steam, ca la revenirea lui sa nu fie toate trimise ca noi", async () => {
  const seeded: string[][] = [];
  const versions: number[] = [];
  const { deps, sentPayloads } = makeDiscountDeps({
    seedSeenDiscounts: async (_g: string, hashes: string[]) => { seeded.push(hashes); },
    setSeenHashVersion: async (_g: string, _field: "seenHashVersionUpdates" | "seenHashVersionDiscounts", version: number) => {
      versions.push(version); return { matchedCount: 1, modifiedCount: 1 };
    }
  });
  const svc = createDiscountNotificationService(deps);
  const guild: DiscountGuild = { _id: "g-epic", discountsSubscribed: true, discountChannelId: "channel-d", pendingDiscounts: [], currency: "RON" };
  const epic = { id: "e1", title: "Gratis", store: "Epic Games" };
  await svc.processGuildDiscounts(noopDiscordClient, guild, [epic]);
  assert.deepEqual([seeded.length, versions.length, sentPayloads.length], [0, 0, 0]);
  await svc.processGuildDiscounts(noopDiscordClient, guild, [epic, { id: "s1", title: "Hades", store: "Steam" }]);
  assert.deepEqual(seeded, [["e1", "s1"]]);
  assert.equal(versions.length, 1);
  assert.equal(sentPayloads.length, 0);
});

test("DiscountService: cand pica si reducerile, si alertele de pret, eroarea reducerilor nu se pierde", async () => {
  const guild = { _id: "g1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2, pendingDiscounts: [], currency: "USD", priceAlerts: [{ gameKey: "joc", gameName: "Joc", threshold: 5, currency: "USD" }] };
  const logs: string[] = [];
  const { deps } = makeDiscountDeps({
    GuildModel: { find: () => ({ lean: async () => [guild] }), updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }) },
    logger: (_level, _context, message) => { logs.push(message); },
    fetchDeals: async () => { throw new Error("magazine cazute"); },
    processGuildPriceAlerts: async () => { throw new Error("alerte cazute"); }
  });
  await assert.rejects(createDiscountNotificationService(deps).checkForDiscounts(noopDiscordClient), /magazine cazute/);
  assert.ok(logs.some(message => /Alertele de pret au esuat si ele/.test(message)));
});

const SUBSCRIBED: DiscountGuild = {
  _id: "guild-1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2, pendingDiscounts: [], currency: "EUR"
};

test("DiscountService: notificarea are butoane pentru fiecare reducere si istoricul ei de pret", async () => {
  const shown: DealInfo[] = [];
  const { deps, sentPayloads } = makeDiscountDeps({
    readDealPriceHistory: async () => Array.from({ length: 10 }, (_, day) => ({ price: day === 3 ? 1 : 5, at: new Date(Date.now() - day * 86_400_000) })),
    buildDealEmbed: deal => { shown.push(deal); return { title: requiredText(deal.title) }; }
  });
  const deals: DiscountDeals = Array.from({ length: 6 }, (_, index) => ({
    id: `d${index}`, title: `Game ${index}`, appId: String(index + 1), salePrice: "2", currency: "EUR", store: "Steam", link: "https://store.steampowered.com/app/1"
  }));
  await createDiscountNotificationService(deps).processGuildDiscounts(noopDiscordClient, SUBSCRIBED, deals);

  assert.deepEqual(sentPayloads.map(payload => listOf(recordOf(payload).components).length), sentPayloads.map(payload => listOf(payload.embeds).length), "fiecare reducere are randul ei");
  assert.ok(sentPayloads.every(payload => listOf(payload.embeds).length <= 5), "Discord accepta cel mult 5 randuri de butoane intr-un mesaj");
  assert.deepEqual(itemAt(shown, 0).lowestSeen, { price: 1, isCurrent: false, days: 10 });
});

test("DiscountService: istoricul de pret necitit nu opreste notificarea", async () => {
  const { deps, sentPayloads } = makeDiscountDeps({ readDealPriceHistory: async () => { throw new Error("Mongo lent"); } });
  await createDiscountNotificationService(deps).processGuildDiscounts(noopDiscordClient, SUBSCRIBED, [{ id: "d1", title: "Game A", salePrice: "2", currency: "EUR" }]);
  assert.equal(sentPayloads.length, 1);
});
