import test from "node:test";
import { valueAt } from "../recordedValuePath.js";
import assert from "node:assert/strict";

import type { PriceValue } from "../../shared/currencyTypes.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import type { DealInfo } from "../../sources/sourceTypes.js";

import installDealScore from "../../features/game-info/commands/dealScoreInteractionHandler.js";
import { UserFacingError, errorMessage } from "../../shared/errors.js";
import type { DealPricePoint } from "../../features/game-info/dealPriceHistoryService.js";
import { textFrom } from "../../shared/plainValues.js";
import { requiredText } from "../requiredValues.js";

function makeInteraction(game: string) {
  return {
    commandName: "deal-score",
    guild: { id: "guild-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getString: (name: string) => name === "game" ? game : null
    },
    reply: async (payload: unknown) => payload,
    followUp: async (payload: unknown) => payload
  };
}

function brokenSourcesHarness() {
  const { handler, replies } = makeHarness(null, null);
  return { command: handler, replies };
}

function makeHarness(settings: GuildSettings | null, deals: DealInfo[] | null, history: DealPricePoint[] = []) {
  const replies: unknown[] = [];
  const logs: string[] = [];
  const handler = installDealScore.createDealScoreInteractionHandler({
    logger: () => undefined,
    enforceCooldown: async () => true,
    startCommandLog: () => (status?: string) => { if (status) logs.push(status); },
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { replies.push(payload); return payload; },
    getDealsCacheData: () => deals,
    setDealsCache: () => undefined,
    fetchDeals: async () => { throw new Error("magazine indisponibile"); },
    recordDealPriceSnapshots: async () => deals?.length ?? 0,
    readDealPriceHistory: async () => history,
    getGuildSettings: async () => settings,
    formatPrice: (value: PriceValue, currencyCode?: string | null) => `${currencyCode || "USD"} ${value}`,
    DEFAULT_CURRENCY: "USD"
  });
  return { handler, replies, logs };
}

test("scoreDeal acorda scor mare reducerilor puternice cu semnale bune", () => {
  const scored = installDealScore.scoreDeal({
    title: "Elden Ring",
    store: "Steam",
    normalPrice: 60,
    salePrice: 20,
    discountPercent: 67,
    qualityScore: 95,
    popularityScore: 90
  }, "USD");

  assert.ok(scored.score >= 6);
  assert.ok(scored.reasons.some(reason => reason.includes("67%")));
});

test("scoreDeal diferentiaza doua reduceri egale prin pozitia fata de istoricul real", () => {
  const deal: DealInfo = { title: "Game", store: "Steam", currency: "EUR", normalPrice: 60, salePrice: 20, discountPercent: 67 };
  const atMinimum = installDealScore.scoreDeal(deal, "EUR", {
    sampleCount: 4,
    historicalMin: 20,
    recentMedian: 32,
    confidence: "medium"
  });
  const aboveUsual = installDealScore.scoreDeal(deal, "EUR", {
    sampleCount: 4,
    historicalMin: 8,
    recentMedian: 14,
    confidence: "medium"
  });
  assert.ok(atMinimum.score > aboveUsual.score);
  assert.match(atMinimum.reasons.join(" "), /minim istoric 20/);
});

test("scoreDeal declara incredere redusa cand istoricul este insuficient", () => {
  const scored = installDealScore.scoreDeal({ title: "Game", store: "Epic", salePrice: 10, discountPercent: 50 }, "USD", {
    sampleCount: 2,
    historicalMin: 9,
    recentMedian: 9.5,
    confidence: "low"
  });
  assert.equal(scored.confidence, "low");
  assert.match(scored.reasons.join(" "), /istoric insuficient \(2\/3/);
});

test("/deal-score foloseste ofertele din cache si afiseaza scorul potrivit", async () => {
  const deals: DealInfo[] = [
    { title: "Other Game", store: "Epic", salePrice: 5, normalPrice: 10, discountPercent: 50 },
    { title: "Elden Ring Deluxe", store: "Steam", salePrice: 19.99, normalPrice: 59.99, discountPercent: 67, qualityScore: 95 }
  ];
  const { handler, replies, logs } = makeHarness({ _id: "guild-1", currency: "EUR" }, deals);

  await handler.handleDealScore(makeInteraction("elden ring"));

  assert.deepEqual(logs, ["ok"]);
  const payload = replies[0];
  assert.match(textFrom(valueAt(payload, "embeds", 0, "title")), /Elden Ring Deluxe/);
  assert.match(textFrom(valueAt(payload, "embeds", 0, "description")), /Scor:/);
  assert.match(textFrom(valueAt(payload, "embeds", 0, "fields", 0, "value")), /reducere 67%/);
  assert.match(textFrom(valueAt(payload, "embeds", 0, "fields", 0, "value")), /istoric insuficient/);
});

test("/deal-score spune ca istoricul nu a putut fi citit, nu ca este prea scurt", () => {
  const { reasons, confidence } = installDealScore.scoreDeal({ title: "Game", store: "Epic", salePrice: 10, discountPercent: 50 }, "USD", null);
  assert.equal(confidence, "low");
  assert.match(reasons.join(" "), /istoricul preturilor nu a putut fi citit acum/);
  assert.doesNotMatch(reasons.join(" "), /istoric insuficient/);
});

test("/deal-score foloseste numai seria istorica furnizata pentru oferta selectata", async () => {
  const deals: DealInfo[] = [
    { title: "Elden Ring", store: "Steam", currency: "EUR", salePrice: 20, normalPrice: 60, discountPercent: 67 }
  ];
  const history: DealPricePoint[] = [20, 28, 34].map((price, index) => ({ price, at: new Date(2026, 0, index + 1) }));
  const { handler, replies } = makeHarness({ _id: "guild-1", currency: "EUR" }, deals, history);
  await handler.handleDealScore(makeInteraction("Elden Ring"));
  const payload = replies[0];
  assert.match(textFrom(valueAt(payload, "embeds", 0, "fields", 0, "value")), /minim istoric 20/);
  assert.match(textFrom(valueAt(payload, "embeds", 0, "fields", 0, "value")), /incredere medium/);
});

test("scoreDeal da acelasi scor aceleiasi oferte, indiferent de valuta serverului", () => {
  const inDollars = installDealScore.scoreDeal({ title: "Game", store: "Steam", currency: "USD", normalPrice: 20, salePrice: 5, discountPercent: 75 }, "USD");
  const inLei = installDealScore.scoreDeal({ title: "Game", store: "Steam", currency: "RON", normalPrice: 100, salePrice: 25, discountPercent: 75 }, "RON");
  assert.equal(inLei.score, inDollars.score);
  assert.match(inLei.reasons.join(" "), /pret curent 25 RON/);
});

test("scoreDeal foloseste valuta serverului cand oferta nu isi declara valuta", () => {
  const deal: DealInfo = { title: "Game", store: "Epic", salePrice: 25, discountPercent: 75 };
  assert.ok(installDealScore.scoreDeal(deal, "RON").score > installDealScore.scoreDeal(deal, "USD").score);
});

test("scoreDeal arata popularitatea ca numar de recenzii, nu scorul intern de ordonare", () => {
  const steam = installDealScore.scoreDeal({ title: "Game", store: "Steam", salePrice: 10, discountPercent: 50, popularityScore: 165, qualityScore: 90, totalReviews: 1200 }, "USD");
  assert.ok(steam.reasons.includes("popularitate 1200 recenzii"));
  const epic = installDealScore.scoreDeal({ title: "Game", store: "Epic Games", salePrice: 10, discountPercent: 50, popularityScore: 135 }, "USD");
  assert.ok(epic.reasons.includes("popularitate indisponibila"));
  assert.ok(epic.reasons.includes("calitate indisponibila"));
});

test("/deal-score fara oferta spune ce magazin nu a raspuns complet", async () => {
  const { handler, replies } = makeHarness(null, [{ title: "Portal", store: "Steam", salePrice: 3, currency: "USD" }]);
  await handler.handleDealScore(makeInteraction("Hades"));
  assert.match(requiredText(replies.at(-1)), /Nu am gasit o oferta activa comparabila.*\nNu a raspuns complet: Epic Games/);
});

test("/deal-score raporteaza sursele cazute ca eroare de comanda", async () => {
  const { command, replies } = brokenSourcesHarness();
  await assert.rejects(async () => await command.handleDealScore(makeInteraction("Hades")), error => error instanceof UserFacingError
    && /Nu am putut incarca ofertele/.test(error.message)
    && !/magazine indisponibile/.test(error.message)
    && errorMessage(error.cause) === "magazine indisponibile");
  assert.equal(replies.length, 0);
});
