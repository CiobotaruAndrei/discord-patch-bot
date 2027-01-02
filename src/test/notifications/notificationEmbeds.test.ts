import { COLORS } from "../../features/command-cache/runtimeLimits.js";
import test from "node:test";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";

import { createNotificationEmbeds } from "../../features/command-presentation/notificationEmbeds.js";
import { describeValue, textFrom } from "../../shared/plainValues.js";
import { requiredText } from "../requiredValues.js";

class FakeEmbed {
  color: unknown;
  title: unknown;
  footer: unknown;
  url: unknown;
  description: unknown;
  image: unknown;
  thumbnail: unknown;
  timestamp: unknown;
  author: unknown;
  fields: unknown[] = [];
  setColor(value: unknown) { this.color = value; return this; }
  setTitle(value: unknown) { this.title = value; return this; }
  setFooter(value: unknown) { this.footer = value; return this; }
  setURL(value: unknown) { this.url = value; return this; }
  setDescription(value: unknown) { this.description = value; return this; }
  setImage(value: unknown) { this.image = value; return this; }
  setThumbnail(value: unknown) { this.thumbnail = value; return this; }
  setTimestamp(value: unknown) { this.timestamp = value; return this; }
  setAuthor(value: unknown) { this.author = value; return this; }
  addFields(...fields: unknown[]) { this.fields.push(...fields); return this; }
}

const embeds = createNotificationEmbeds({
  EmbedBuilder: FakeEmbed,
  COLORS: { ...COLORS, SUCCESS: 1, ERROR: 2, FREE: 3 },
  truncate: (value, maxLen) => textFrom(value).slice(0, maxLen),
  DEFAULT_CURRENCY: "EUR",
  formatPrice: (value, currencyCode) => `${describeValue(value)} ${describeValue(currencyCode)}`
});

test("buildUpdateEmbed compact trimite doar indicatia de titlu, detailed include excerpt, imagine si timestamp", () => {
  const latest = {
    title: "Patch 1.2",
    link: "https://example.com/patch",
    excerpt: "Note de patch",
    image: "https://img.example/full.png",
    thumbnail: "https://img.example/thumb.png",
    timestamp: "2026-07-01T10:00:00.000Z"
  };

  const compact = embeds.buildUpdateEmbed("Jocul Meu", latest, "compact");
  assert.equal(compact.description, "Apasa pe titlu pentru a citi patch-ul.");
  assert.equal(compact.image, undefined);

  const detailed = embeds.buildUpdateEmbed("Jocul Meu", latest);
  assert.equal(detailed.description, "Note de patch");
  assert.equal(detailed.image, "https://img.example/full.png");
  assert.equal(detailed.thumbnail, "https://img.example/thumb.png");
  assert.ok(detailed.timestamp instanceof Date);
  assert.equal(detailed.url, "https://example.com/patch");
});

test("buildDealEmbed marcheaza jocurile gratuite cu culoarea FREE si titlul Gratuit, reducerile cu ERROR", () => {
  const freeDeal = embeds.buildDealEmbed({ title: "Joc Gratis", salePrice: "0", normalPrice: "10", store: "Epic", link: "https://x" }, "compact");
  assert.equal(freeDeal.color, 3);
  assert.ok(requiredText(freeDeal.title).startsWith("Gratuit: "));
  assert.ok(requiredText(freeDeal.description).includes("GRATUIT"));

  const discountDeal = embeds.buildDealEmbed({ title: "Joc Redus", salePrice: "5", normalPrice: "10", store: "Steam", link: "https://y", savings: 50 });
  assert.equal(discountDeal.color, 2);
  assert.ok(requiredText(discountDeal.title).startsWith("Reducere: "));
  assert.ok(requiredText(discountDeal.description).includes("50%"));
  assert.equal(discountDeal.fields.length, 3);
});

test("buildDealEmbed detailed plafoneaza savings la 0-100 si arata platformele intr-un camp separat", () => {
  const weird = embeds.buildDealEmbed({
    title: "Joc",
    salePrice: "5",
    normalPrice: "10",
    store: "Steam",
    link: "https://z",
    savings: 250,
    extraDetails: "  Win, Mac  "
  });
  assert.ok(requiredText(weird.description).includes("100%"));
  const detailsField = weird.fields.find(field => valueAt(field, "name") === "Platforme");
  assert.equal(valueAt(detailsField, "value"), "Win, Mac");
});

test("notificarea de reducere arata cel mai mic pret vazut, pe scurt si detaliat, doar cand il stie", () => {
  const deal = { id: "d1", title: "Portal", salePrice: "1.99", normalPrice: "9.99", savings: 80, currency: "EUR", store: "Steam" };
  const shown = (seen: { price: number; isCurrent: boolean; days: number } | undefined, mode: "compact" | "detailed") =>
    JSON.stringify(embeds.buildDealEmbed({ ...deal, ...(seen ? { lowestSeen: seen } : {}) }, mode, "EUR"));
  assert.match(shown({ price: 0.99, isCurrent: false, days: 40 }, "compact"), /0\.99 EUR in ultimul an \(40 zile urmarite\)/);
  assert.match(shown({ price: 1.99, isCurrent: true, days: 40 }, "detailed"), /Cel mai mic pret.*cel mai mic pret vazut de bot in ultimul an \(40 zile/);
  assert.doesNotMatch(shown(undefined, "detailed"), /mai mic pret/i);
});

test("un joc oferit gratuit fara pret cunoscut nu apare cu pret vechi 0", () => {
  const deal = { title: "The Survivalists", store: "Epic Games", link: "https://store.epicgames.com/x", normalPrice: "0.00", salePrice: "0.00", savings: 100, currency: "RON" };
  assert.equal(embeds.buildDealEmbed(deal, "compact").description, "**Epic Games** | **GRATUIT**\n[Apasa aici pentru link](https://store.epicgames.com/x)");
  const detailed = embeds.buildDealEmbed(deal, "detailed");
  assert.equal(detailed.description, "**Epic Games** il ofera gratuit!\n\n");
  assert.deepEqual(detailed.fields.map(field => valueAt(field, "name")), ["Pret Nou", "Link"]);
  const known = embeds.buildDealEmbed({ ...deal, normalPrice: "99.00" }, "compact");
  assert.match(requiredText(known.description), /~~99\.00 RON~~ -> \*\*GRATUIT\*\*/);
});
