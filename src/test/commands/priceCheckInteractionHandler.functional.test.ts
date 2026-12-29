import test from "node:test";
import { valueAt } from "../recordedValuePath.js";
import { listOf, textOf } from "../../shared/unknownValues.js";
import assert from "node:assert/strict";

import type { DealInfo } from "../../sources/sourceTypes.js";
import { buildPriceCheckEmbed, findComparableDeals } from "../../features/game-info/commands/priceCheckComparison.js";

import installPriceCheck from "../../features/game-info/commands/priceCheckInteractionHandler.js";

function fieldsOf(value: unknown): Array<{ name: string; value: string }> {
  return listOf(value).map(field => ({ name: textOf(valueAt(field, "name")), value: textOf(valueAt(field, "value")) }));
}

function makeInteraction(query: string) {
  return {
    commandName: "price-check",
    guild: { id: "guild-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getString: (name: string) => name === "joc" ? query : null
    },
    reply: async (payload: unknown) => payload,
    followUp: async (payload: unknown) => payload
  };
}

test("/price-check compara Steam cu sursele externe si ignora Steam/entry-uri fara titlu", async () => {
  const replies: unknown[] = [];
  const logStatuses: string[] = [];
  const deals: DealInfo[] = [
    { title: "Elden Ring", store: "Steam", salePrice: 20, currency: "EUR", link: "https://store.steampowered.com/app/1245620" },
    { title: "", store: "External Empty", salePrice: 10, currency: "EUR", link: "https://example.test/empty" },
    { title: "Elden Ring Shadow", store: "Humble", salePrice: "29.99", currency: "EUR", link: "https://example.test/elden" }
  ];
  const handler = installPriceCheck.createPriceCheckInteractionHandler({
    enforceCooldown: async () => true,
    startCommandLog: () => status => { logStatuses.push(status || ""); },
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { replies.push(payload); return payload; },
    searchSteamGameByName: async () => [{ id: "1245620", name: "Elden Ring" }],
    chooseBestSteamMatch: items => items[0] ?? null,
    fetchSteamPriceDetails: async () => ({
      name: "Elden Ring",
      is_free: false,
      price_overview: { initial: 5999, final: 3999, discount_percent: 33 }
    }),
    getDealsCacheData: () => deals,
    setDealsCache: () => undefined,
    fetchDeals: async () => [],
    getGuildSettings: async () => ({ _id: "guild-1", currency: "EUR" }),
    formatPrice: (value, currency) => `${value} ${currency || "EUR"}`,
    DEFAULT_CURRENCY: "EUR",
    MessageFlags: { Ephemeral: 64 }
  });

  await handler.handlePriceCheck(makeInteraction("elden ring"));

  assert.match(String(replies[0]), /Se incarca/);
  assert.equal(valueAt(replies, 1, "embeds", 0, "color"), 0x2ecc71);
  const fields = fieldsOf(valueAt(replies, 1, "embeds", 0, "fields"));
  assert.ok(fields.some(field => field.name === "Steam" && /Steam \[verde\]/.test(field.value)));
  assert.ok(fields.some(field => field.name === "Humble" && /29.99 EUR/.test(field.value)));
  assert.ok(!fields.some(field => field.name === "External Empty"));
  assert.deepEqual(logStatuses, ["ok"]);
});

test("/price-check embed explica lipsa surselor externe cand fetch-ul pica", () => {
  const embed = buildPriceCheckEmbed(
    "elden",
    "1245620",
    { name: "Elden Ring", price_overview: { initial: 5999, final: 3999, discount_percent: 33 } },
    [],
    "EUR",
    (value, currency) => `${value} ${currency || "EUR"}`,
    "Nu am putut incarca sursele externe acum."
  );

  const fields = fieldsOf(embed.fields);
  assert.equal(embed.color, 0x2ecc71);
  assert.ok(fields.some(field => field.name === "Alte surse" && /Nu am putut incarca sursele externe/.test(field.value) && !/timeout/.test(field.value)));
});

test("findComparableDeals: nu mai face false-match pe substring pentru nume generice (R[P3])", () => {
  const deals: DealInfo[] = [
    { title: "Lego Worlds", store: "GOG", salePrice: 5, currency: "EUR" },
    { title: "DOOM Eternal", store: "Humble", salePrice: 10, currency: "EUR" },
    { title: "Elden Ring", store: "Steam", salePrice: 30, currency: "EUR" }
  ];
  const matches = findComparableDeals(deals, "doom", "DOOM Eternal", "");
  assert.deepEqual(matches.map(deal => deal.title), ["DOOM Eternal"], "doar potrivirea pe token reala; 'doom' nu mai prinde 'lego' prin substring, iar magazinul Steam e exclus");
});

test("findComparableDeals: appId Steam exact = potrivire sigura chiar daca titlul difera (R[P3])", () => {
  const deals: DealInfo[] = [{ title: "titlu localizat diferit", store: "GOG", appId: "1245620", salePrice: 20, currency: "EUR" }];
  const matches = findComparableDeals(deals, "elden ring", "ELDEN RING", "1245620");
  assert.equal(matches.length, 1, "acelasi appId Steam confirma jocul indiferent de titlu");
});

test("findComparableDeals nu compara alt joc: token generic, subsir sau titlu mai scurt decat cautarea", () => {
  const titlesFor = (query: string, titles: string[]) =>
    findComparableDeals(titles.map(title => ({ title, store: "GOG", salePrice: "10" })), query, query, "").map(deal => deal.title);
  assert.deepEqual(titlesFor("go", ["Lego Worlds"]), []);
  assert.deepEqual(titlesFor("doom", ["Doomsday Survivors"]), []);
  assert.deepEqual(titlesFor("Elden Ring Nightreign", ["Elden Ring"]), []);
  assert.deepEqual(titlesFor("elden ring", ["Elden Ring Deluxe Edition"]), ["Elden Ring Deluxe Edition"]);
  assert.deepEqual(titlesFor("Elden Ring Nightreign Deluxe Edition", ["Elden Ring Nightreign", "Elden Ring"]), ["Elden Ring Nightreign"]);
});
