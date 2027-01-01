import test from "node:test";
import assert from "node:assert/strict";
import { inLanguage } from "../../shared/language/botLanguage.js";

import { closestTitleMatches, matchGameTitle } from "../../shared/gameTitleMatching.js";
import { closestDealCandidates, selectBestDeal } from "../../features/game-info/commands/dealScoreInteractionHandler.js";
import { findComparableDeals } from "../../features/game-info/commands/priceCheckComparison.js";
import { buildEndingDealsEmbed, findExternalStores } from "../../features/game-info/commands/dealsEmbeds.js";
import { parseDealEnd } from "../../domain/deals/dealEndDate.js";
import { makeDealInfo } from "../typedTestBuilders.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import { requiredText } from "../requiredValues.js";

test("potrivirea titlului claseaza exact peste titlurile mai lungi si peste potrivirile aproximative", () => {
  assert.deepEqual(matchGameTitle("Elden Ring", "ELDEN RING"), { rank: 3, extraTokens: 0 });
  assert.deepEqual(matchGameTitle("elden ring", "Elden Ring Shadow of the Erdtree"), { rank: 2, extraTokens: 4 });
  assert.equal(matchGameTitle("elden rin", "Elden Ring")?.rank, 2, "ultimul cuvant poate fi un prefix");
  assert.equal(matchGameTitle("ri", "Elden Ring"), null, "un prefix prea scurt nu potriveste");
  assert.equal(matchGameTitle("counter strike global offensive", "Counter Strike Global")?.rank, 1);
  assert.equal(matchGameTitle("elden ring nightreign", "Elden Ring"), null, "un titlu mai scurt decat cautarea nu e acelasi joc");
  assert.equal(matchGameTitle("doom", "Little Doomsday"), null, "subsirul din mijlocul unui cuvant nu mai potriveste");
  assert.deepEqual(
    closestTitleMatches(["Doom Eternal", "DOOM", "Doom 3", "Doom"], "doom", title => title),
    ["DOOM", "Doom"]
  );
});

test("potrivirea aproximativa nu trece la alta continuare sau la alt joc din serie (review PR #1105)", () => {
  assert.equal(matchGameTitle("Borderlands 3 Deluxe Edition", "Borderlands 2"), null);
  assert.equal(matchGameTitle("Borderlands Deluxe Edition", "Borderlands 2"), null);
  assert.equal(matchGameTitle("Final Fantasy X Deluxe Edition", "Final Fantasy"), null);
  assert.equal(matchGameTitle("call of duty vanguard", "Call of Duty Ghosts"), null);
  assert.equal(matchGameTitle("Borderlands 3 Deluxe Edition", "Borderlands 3")?.rank, 1);
  assert.equal(matchGameTitle("Borderlands III Deluxe Edition", "Borderlands 3")?.rank, 1);
  assert.equal(matchGameTitle("grand theft auto san andreaz", "Grand Theft Auto San Andreas")?.rank, 1, "o greseala de tastare ramane acceptata");
});

test("deal-score si game overview puncteaza jocul cautat, nu DLC-ul mai ieftin cu reducere mai mare", async () => {
  const port = { readDealPriceHistory: async () => [], recordDealPriceSnapshots: async () => 0, logger: () => undefined };
  const deals: DealInfo[] = [
    makeDealInfo({ id: "dlc", title: "Elden Ring Shadow of the Erdtree", salePrice: "2.00", normalPrice: "40.00", savings: 95, store: "Fanatical" }),
    makeDealInfo({ id: "ost", title: "ELDEN RING Soundtrack", salePrice: "1.00", normalPrice: "20.00", savings: 95, store: "GOG" }),
    makeDealInfo({ id: "game-gmg", title: "ELDEN RING", salePrice: "30.00", normalPrice: "60.00", savings: 50, store: "GreenManGaming" }),
    makeDealInfo({ id: "game-steam", title: "Elden Ring", salePrice: "36.00", normalPrice: "60.00", savings: 40, store: "Steam" })
  ];
  assert.deepEqual(closestDealCandidates(deals, "elden ring").map(deal => deal.id), ["game-gmg", "game-steam"]);
  assert.equal((await selectBestDeal(port, deals, "elden ring", "USD"))?.deal.id, "game-gmg", "intre ofertele aceluiasi joc castiga cea mai buna");
  assert.equal((await selectBestDeal(port, deals, "shadow of the erdtree", "USD"))?.deal.id, "dlc");
  assert.equal(await selectBestDeal(port, deals, "hollow knight", "USD"), null);
});

test("deal-score citeste istoric doar pentru un numar marginit de candidati", () => {
  const deals = Array.from({ length: 40 }, (_, index) => makeDealInfo({ id: `d${index}`, title: "Portal", store: `Store ${index}` }));
  assert.equal(closestDealCandidates(deals, "portal").length, 10);
});

test("price-check pastreaza doar acelasi joc cand exista potrivire sigura si ordoneaza dupa apropiere", () => {
  const deals: DealInfo[] = [
    makeDealInfo({ id: "deluxe", title: "Elden Ring Deluxe Edition", store: "Fanatical" }),
    makeDealInfo({ id: "dlc", title: "Elden Ring Shadow of the Erdtree", store: "GOG" }),
    makeDealInfo({ id: "steam", title: "Elden Ring", store: "Steam" }),
    makeDealInfo({ id: "exact", title: "ELDEN RING", store: "GreenManGaming" }),
    makeDealInfo({ id: "by-app", title: "Elden Ring PC Key", store: "Humble", appId: "1245620" })
  ];
  assert.deepEqual(findComparableDeals(deals, "elden ring", "ELDEN RING", "1245620").map(deal => deal.id), ["by-app", "exact"]);
  assert.deepEqual(
    findComparableDeals(deals.filter(deal => deal.id === "deluxe" || deal.id === "dlc"), "elden ring", "ELDEN RING", "").map(deal => deal.id),
    ["deluxe", "dlc"],
    "fara potrivire exacta raman editiile, cele mai apropiate primele"
  );
});

test("ending deals exclude ofertele expirate, trateaza data fara ora ca sfarsitul zilei si nu se opreste la primele 30 de oferte", async () => {
  const now = Date.parse("2026-12-22T12:00:00.000Z");
  const filler = Array.from({ length: 35 }, (_, index) => makeDealInfo({ id: `f${index}`, title: `Filler ${index}` }));
  const enriched: string[] = [];
  const embed = await buildEndingDealsEmbed(
    {
      enrichDealData: async deal => { enriched.push(requiredText(deal.id)); return deal; },
      formatPrice: value => `${value} EUR`
    },
    [
      makeDealInfo({ id: "expired", title: "Expired Deal", endsAt: "2026-12-20T00:00:00.000Z" }),
      ...filler,
      makeDealInfo({ id: "today", title: "Ends Today", endDateStr: "22.12.2026" }),
      makeDealInfo({ id: "tomorrow", title: "Ends Tomorrow", endsAt: "2026-12-23T10:00:00.000Z" })
    ],
    "EUR",
    5,
    now
  );
  const titles = (embed.fields ?? []).map(field => field.name);
  assert.deepEqual(titles, ["1. Ends Today", "2. Ends Tomorrow"]);
  assert.equal(enriched.length, 30, "doar ofertele fara termen cunoscut sunt imbogatite, iar plafonul ramane");
  assert.ok(!enriched.includes("today") && !enriched.includes("expired"));
  assert.match(embed.fields?.[1]?.value ?? "", /Expira: <t:\d+:f> \(<t:\d+:R>\)/);
});

test("platforms listeaza magazinele aceluiasi joc pe cuvinte intregi, nu pe subsiruri de caractere", () => {
  const deals: DealInfo[] = [
    makeDealInfo({ id: "knights", title: "Portal Knights", store: "Fanatical" }),
    makeDealInfo({ id: "sequel", title: "Portal 2", store: "GOG" }),
    makeDealInfo({ id: "exact", title: "Portal", store: "GreenManGaming" }),
    makeDealInfo({ id: "steam", title: "Portal", store: "Steam" }),
    makeDealInfo({ id: "app", title: "Portal PC", store: "Humble", appId: "400" }),
    makeDealInfo({ id: "dup", title: "PORTAL", store: "GreenManGaming" })
  ];
  assert.deepEqual(findExternalStores(deals, "portal", "Portal", "400"), ["GreenManGaming", "Humble"]);
  assert.deepEqual(
    findExternalStores(deals.filter(deal => deal.id === "knights"), "portal", "Portal", "400"),
    ["Fanatical"],
    "fara potrivire exacta sau pe appId raman titlurile care contin cautarea"
  );
  assert.deepEqual(findExternalStores([makeDealInfo({ title: "Doom", store: "GOG" })], "doom eternal", "DOOM Eternal", ""), [], "un titlu mai scurt nu e jocul cautat");
});

test("ending deals citeste datele Steam fara an, inclusiv peste Anul Nou", async () => {
  const now = Date.parse("2026-12-23T12:00:00.000Z");
  assert.equal(new Date(parseDealEnd("4 January", now)?.atMs ?? 0).toISOString(), "2027-01-04T23:59:59.999Z");
  assert.equal(new Date(parseDealEnd("December 30", now)?.atMs ?? 0).toISOString(), "2026-12-30T23:59:59.999Z");
  assert.equal(new Date(parseDealEnd("30 Dec @ 10:00am", now)?.atMs ?? 0).toISOString(), "2026-12-30T23:59:59.999Z");
  assert.equal(new Date(parseDealEnd("20 December", now)?.atMs ?? 0).toISOString(), "2026-12-20T23:59:59.999Z", "o data recent trecuta ramane trecuta");
  assert.equal(parseDealEnd("31 February", now), null);
  assert.equal(parseDealEnd("Nespecificat", now), null);
  const embed = await buildEndingDealsEmbed(
    { enrichDealData: async deal => ({ ...deal, endDateStr: "4 January" }), formatPrice: value => `${value} EUR` },
    [makeDealInfo({ id: "steam", title: "Oferta Steam" })],
    "EUR",
    5,
    now
  );
  assert.deepEqual((embed.fields ?? []).map(field => field.name), ["1. Oferta Steam"]);
  assert.match(embed.fields?.[0]?.value ?? "", /Expira: <t:\d+:D>/, "fara ora publicata se arata doar ziua");
});

test("/ending lasa deoparte ofertele fara termen cunoscut si pe un server in engleza", async () => {
  const embed = await inLanguage("en", () => buildEndingDealsEmbed(
    { enrichDealData: async deal => deal, formatPrice: value => `${value} EUR` },
    [makeDealInfo({ id: "gog", title: "Fara termen", endDateStr: "Nespecificat", endsAt: null })],
    "EUR",
    5
  ));
  assert.equal(embed.fields, undefined);
});

test("buildEndingDealsEmbed sorteaza ofertele dupa endsAt si dupa endDateStr DD.MM.YYYY", async () => {
  const embed = await buildEndingDealsEmbed(
    {
      enrichDealData: async deal => deal,
      formatPrice: value => `${value} EUR`
    },
    [
      { id: "late", title: "Later Deal", salePrice: "10", normalPrice: "20", savings: 50, store: "Steam", link: "https://example.com/1", endDateStr: "20.06.2026" },
      { id: "soon", title: "Sooner Deal", salePrice: "5", normalPrice: "20", savings: 75, store: "Epic Games", link: "https://example.com/2", endDateStr: "05.05.2026", endsAt: "2026-05-05T15:00:00.000Z" },
      { id: "mid", title: "Middle Deal", salePrice: "8", normalPrice: "20", savings: 60, store: "Steam", link: "https://example.com/3", endDateStr: "12.05.2026" }
    ],
    "EUR",
    5,
    Date.parse("2026-04-01T00:00:00.000Z")
  );
  const titles = (embed.fields ?? []).map(field => field.name);
  assert.deepEqual(titles, ["1. Sooner Deal", "2. Middle Deal", "3. Later Deal"]);
});
