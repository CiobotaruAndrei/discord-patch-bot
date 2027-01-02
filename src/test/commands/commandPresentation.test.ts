import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import { recordOf } from "../../shared/unknownValues.js";
import attachCommandUi from "../../features/command-presentation/commandPresentation.js";
import { moduleContext } from "../moduleContextStub.js";
import test from "node:test";
import assert from "node:assert/strict";
import { inLanguage } from "../../shared/language/botLanguage.js";
import { itemAt } from "../itemAt.js";
import { textFrom } from "../../shared/plainValues.js";
import { requiredNumber, requiredText } from "../requiredValues.js";

type RecordingEmbed = Record<string, unknown> & { _state: Record<string, unknown> };

function makeRecordingEmbed() {
  const state: Record<string, unknown> = {};
  const embed: RecordingEmbed = { _state: state };
  for (const m of ["setColor", "setTitle", "setFooter", "setURL", "setImage", "setThumbnail", "setTimestamp", "setAuthor", "addFields"]) {
    embed[m] = (...args: unknown[]) => { state[m] = args.length === 1 ? args[0] : args; return embed; };
  }
  embed.setDescription = (val: unknown) => { state.description = val; return embed; };
  return embed;
}

function makePresentationContext() {
  const embeds: RecordingEmbed[] = [];
  const context = {
    crypto: { randomBytes: () => ({ toString: () => "abcd1234" }) },
    EmbedBuilder: class { constructor() { const e = makeRecordingEmbed(); embeds.push(e); return e; } },
    ActionRowBuilder: class { addComponents() { return this; } },
    ButtonBuilder: class { setCustomId() { return this; } setLabel() { return this; } setStyle() { return this; } setDisabled() { return this; } },
    ButtonStyle: { Primary: 1, Secondary: 2 },
    ComponentType: { Button: 2 },
    MessageFlags: { Ephemeral: 64 },
    logger: () => undefined,
    checkUserCooldown: () => ({ allowed: true }),
    COLORS: { SUCCESS: 1, ERROR: 2, FREE: 3, DARK: 4 },
    truncate: (v: unknown, max: number) => textFrom(v).slice(0, max),
    DEFAULT_CURRENCY: "USD",
    formatPrice: (v: unknown, _cur?: string) => {
      const n = requiredNumber(v);
      return Number.isFinite(n) ? `$${n.toFixed(2)}` : "$—";
    },
    COLLECTOR_TIMEOUT_MS: 60_000,
    MAX_FUZZY_SEARCH_INPUT: 100,
    httpReq: async () => ({ data: {} })
  };
  const ui = attachCommandUi.createCommandPresentation(moduleContext<Parameters<typeof attachCommandUi.createCommandPresentation>[0]>(context));
  return { ui, embeds };
}

test("safeEdit: cand editReply esueaza, trimite un followUp ephemeral de fallback (nu lasa userul fara raspuns)", async () => {
  const { ui } = makePresentationContext();
  const followUps: DiscordReplyPayload[] = [];
  const interaction = {
    deferred: true,
    replied: false,
    editReply: async () => { throw new Error("Invalid Form Body (mesaj prea lung)"); },
    followUp: async (payload: DiscordReplyPayload) => { followUps.push(payload); return {}; }
  };
  const result = await ui.safeEdit(interaction, { content: "x".repeat(5000) });
  assert.equal(result, null, "safeEdit intoarce null la esec");
  assert.equal(followUps.length, 1, "s-a trimis un followUp de fallback");
  assert.equal(recordOf(itemAt(followUps, 0)).flags, 64, "fallback-ul e ephemeral");
  assert.match(requiredText(recordOf(itemAt(followUps, 0)).content), /nu am putut afisa/i);
});

test("safeEdit: daca si followUp-ul de fallback esueaza, nu arunca (best-effort)", async () => {
  const { ui } = makePresentationContext();
  const interaction = {
    deferred: true,
    replied: false,
    editReply: async () => { throw new Error("edit fail"); },
    followUp: async () => { throw new Error("followUp fail"); }
  };
  const result = await ui.safeEdit(interaction, { content: "x" });
  assert.equal(result, null);
});

test("buildDealEmbed: savings undefined/null/NaN nu produce 'undefined%' sau 'NaN%'", () => {
  const { ui, embeds } = makePresentationContext();
  for (const badSavings of [undefined, null, NaN, "abc"]) {
    embeds.length = 0;
    ui.buildDealEmbed(
      moduleContext<Parameters<typeof ui.buildDealEmbed>[0]>({ title: "Game", store: "Steam", salePrice: "10", normalPrice: "20", savings: badSavings, link: "https://x" }),
      "detailed",
      "USD"
    );
    const desc = requiredText(itemAt(embeds, 0)._state.description);
    assert.doesNotMatch(desc, /undefined%|NaN%/, `savings=${JSON.stringify(badSavings)} → ${desc}`);
    assert.match(desc, /reducere de \*\*0%\*\*/, "fallback la 0% pe savings invalid");
  }
});

test("buildDealEmbed: savings numeric valid se afiseaza rotunjit", () => {
  const { ui, embeds } = makePresentationContext();
  ui.buildDealEmbed(
    { title: "Game", store: "Steam", salePrice: "10", normalPrice: "20", savings: 49.7, qualityScore: 92.4, totalReviews: 1500, link: "https://x" },
    "detailed",
    "USD"
  );
  const desc = requiredText(itemAt(embeds, 0)._state.description);
  assert.match(desc, /reducere de \*\*50%\*\*/, "savings 49.7 → 50 rotunjit");
  assert.match(desc, /Calitate:\*\* 92% aprecieri/, "qualityScore rotunjit");
  assert.match(desc, /1500 recenzii/);
});

test("buildDealEmbed: savings peste 100 e clampat la 100% (snapshot corupt nu produce 999%)", () => {
  const { ui, embeds } = makePresentationContext();
  ui.buildDealEmbed(
    { title: "Game", store: "Steam", salePrice: "10", normalPrice: "20", savings: 999, link: "https://x" },
    "detailed",
    "USD"
  );
  const desc = requiredText(itemAt(embeds, 0)._state.description);
  assert.match(desc, /reducere de \*\*100%\*\*/, "savings 999 → clampat la 100%");
  assert.doesNotMatch(desc, /999/, "procentul brut corupt nu trebuie sa apara");
});

test("data expirarii apare ca data Discord, deci in limba si ora fiecarui cititor", () => {
  const { ui, embeds } = makePresentationContext();
  const end = Date.UTC(2027, 0, 4, 18) / 1000;
  const describe = (deal: { endsAt?: string; endDateStr?: string }) => {
    embeds.length = 0;
    ui.buildDealEmbed({ title: "Game", store: "Steam", salePrice: "10", normalPrice: "20", savings: 50, link: "https://x", ...deal }, "detailed", "USD");
    return requiredText(itemAt(embeds, 0)._state.description);
  };
  assert.ok(describe({ endsAt: "2027-01-04T18:00:00.000Z", endDateStr: "04.01.2027" }).includes(`<t:${end}:f>`));
  assert.match(describe({ endDateStr: "04.01.2027" }), /<t:\d+:D>/);
  assert.doesNotMatch(describe({ endDateStr: "Nespecificat" }), /Expira/);
  embeds.length = 0;
  inLanguage("en", () => ui.buildSteamPriceEmbed({ type: "game", name: "Demo", is_free: false, price_overview: { initial: 2000, final: 1000, discount_percent: 50 } }, 1, null));
  assert.match(requiredText(itemAt(embeds, 0)._state.description), /unknown/);
  assert.doesNotMatch(requiredText(itemAt(embeds, 0)._state.description), /Nespecificat/);
});

test("buildDealEmbed: qualityScore string nu produce 'NaN% aprecieri'", () => {
  const { ui, embeds } = makePresentationContext();
  ui.buildDealEmbed(
    moduleContext<Parameters<typeof ui.buildDealEmbed>[0]>({ title: "Game", store: "Steam", salePrice: "10", normalPrice: "20", savings: 50, qualityScore: "bogus", totalReviews: "bad", link: "https://x" }),
    "detailed",
    "USD"
  );
  const desc = requiredText(itemAt(embeds, 0)._state.description);
  assert.doesNotMatch(desc, /NaN/, "qualityScore invalid nu trebuie sa apara ca NaN");

  assert.doesNotMatch(desc, /Calitate:/);
});

test("buildSteamPriceEmbed: price_overview cu initial/final lipsa → 'Pretul nu este disponibil'", () => {
  const { ui, embeds } = makePresentationContext();
  ui.buildSteamPriceEmbed(
    moduleContext<Parameters<typeof ui.buildSteamPriceEmbed>[0]>({ type: "game", name: "Demo", is_free: false, price_overview: { discount_percent: 50 } }),
    "100",
    null,
    "USD"
  );
  const desc = requiredText(itemAt(embeds, 0)._state.description);
  assert.match(desc, /Pretul nu este disponibil/, "fara initial/final → indisponibil, nu NaN");
  assert.doesNotMatch(desc, /NaN/);
});

test("buildSteamPriceEmbed: discount_percent lipsa dar final < initial → derivat din preturi", () => {
  const { ui, embeds } = makePresentationContext();
  ui.buildSteamPriceEmbed(
    moduleContext<Parameters<typeof ui.buildSteamPriceEmbed>[0]>({ type: "game", name: "Demo", is_free: false, price_overview: { initial: 2000, final: 1000 } }),
    "100",
    null,
    "USD"
  );
  const desc = requiredText(itemAt(embeds, 0)._state.description);
  assert.match(desc, /reducere activa de \*\*50%\*\*/, "discount derivat 50% din preturi");
});

test("buildSteamPriceEmbed: pret valid fara reducere", () => {
  const { ui, embeds } = makePresentationContext();
  ui.buildSteamPriceEmbed(
    { type: "game", name: "Demo", is_free: false, price_overview: { initial: 1000, final: 1000, discount_percent: 0 } },
    "100",
    null,
    "USD"
  );
  const desc = requiredText(itemAt(embeds, 0)._state.description);
  assert.match(desc, /Nu este la reducere/);
  assert.doesNotMatch(desc, /NaN/);
});

test("buildDealEmbed nu inventeaza calitate si popularitate pentru ofertele fara recenzii", () => {
  const { ui, embeds } = makePresentationContext();
  ui.buildDealEmbed({ title: "Game", store: "Epic Games", salePrice: "10", normalPrice: "20", savings: 50, link: "https://x" }, "detailed", "USD");
  assert.doesNotMatch(requiredText(itemAt(embeds, 0)._state.description), /Calitate|Popularitate|Top Seller/);
});
