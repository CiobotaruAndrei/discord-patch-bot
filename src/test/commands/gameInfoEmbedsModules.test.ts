import test from "node:test";
import assert from "node:assert/strict";
import * as cheerio from "cheerio";

import * as barrel from "../../features/game-info/commands/gameInfoEmbeds.js";
import * as deals from "../../features/game-info/commands/dealsEmbeds.js";
import * as comparison from "../../features/game-info/commands/comparisonEmbeds.js";
import * as steamMetadata from "../../features/game-info/commands/steamMetadataEmbeds.js";
import * as playerCount from "../../features/game-info/commands/playerCountEmbeds.js";
import { embedCharCost } from "../../shared/discordEmbedChunks.js";
import type { SteamAppDetailsSummary } from "../../sources/sourceApis.js";
import { numericPrice } from "../../features/game-info/commands/gameInfoEmbedPrimitives.js";
import { describeValue } from "../../shared/plainValues.js";
import { requiredText } from "../requiredValues.js";

test("barrel-ul gameInfoEmbeds re-exporta exact aceleasi referinte ca modulele pe domenii", () => {
  assert.equal(barrel.buildBestDealsEmbed, deals.buildBestDealsEmbed);
  assert.equal(barrel.buildEndingDealsEmbed, deals.buildEndingDealsEmbed);
  assert.equal(barrel.findExternalStores, deals.findExternalStores);
  assert.equal(barrel.buildReviewTrendEmbed, comparison.buildReviewTrendEmbed);
  assert.equal(barrel.buildCrossplayEmbed, comparison.buildCrossplayEmbed);
  assert.equal(barrel.buildPlatformsEmbed, comparison.buildPlatformsEmbed);
  assert.equal(barrel.buildCoopEmbed, comparison.buildCoopEmbed);
  assert.equal(barrel.buildSystemRequirementsEmbed, steamMetadata.buildSystemRequirementsEmbed);
  assert.equal(barrel.buildGameSizeEmbed, steamMetadata.buildGameSizeEmbed);
  assert.equal(barrel.buildPlayerCountEmbed, playerCount.buildPlayerCountEmbed);
  assert.equal(barrel.buildTopActiveGamesEmbed, playerCount.buildTopActiveGamesEmbed);
  assert.equal(barrel.selectTopActiveGames, playerCount.selectTopActiveGames);
});

test("dealsEmbeds: buildBestDealsEmbed sorteaza dupa scor si filtreaza dupa buget", () => {
  const embed = deals.buildBestDealsEmbed(
    [
      { title: "Scump", salePrice: "60", normalPrice: "60", store: "Steam", link: "https://a" },
      { title: "Ieftin bun", salePrice: "10", normalPrice: "40", store: "Steam", link: "https://b", savings: 75 }
    ],
    50,
    "EUR",
    5,
    (value, cur) => `${value} ${describeValue(cur)}`
  );
  assert.equal(embed.fields?.length, 1);
  assert.ok(requiredText(embed.fields?.[0]?.name).includes("Ieftin bun"));
});

const steamDetails: SteamAppDetailsSummary = {
  name: "Jocul Meu",
  categories: [{ description: "Cross-Platform Multiplayer" }, { description: "Online Co-op" }],
  platforms: { windows: true, mac: false, linux: true }
};

test("comparisonEmbeds: crossplay detectat, co-op enumera modurile, platforms listeaza platformele Steam", () => {
  const crossplay = comparison.buildCrossplayEmbed("q", 1, steamDetails);
  assert.ok(requiredText(crossplay.fields?.[0]?.value).includes("Detectat"));
  const coop = comparison.buildCoopEmbed("q", 1, steamDetails);
  assert.ok(requiredText(coop.description).includes("Online co-op"));
  const platforms = comparison.buildPlatformsEmbed("q", 1, steamDetails, ["Epic"]);
  assert.ok(requiredText(platforms.fields?.[0]?.value).includes("Windows"));
  assert.ok(requiredText(platforms.fields?.[0]?.value).includes("Linux"));
});

test("playerCountEmbeds: buildTopActiveGamesEmbed sorteaza descrescator si omite jocurile fara date", () => {
  const embed = playerCount.buildTopActiveGamesEmbed([
    { game: { key: "a", name: "A" }, players: { appId: "1", playerCount: 100, success: true } },
    { game: { key: "b", name: "B" }, players: { appId: "2", playerCount: 500, success: true } },
    { game: { key: "c", name: "C" }, players: { appId: "3", playerCount: 0, success: false } }
  ]);
  assert.ok(requiredText(embed.fields?.[0]?.name).includes("B"));
  assert.ok(requiredText(embed.description).includes("1 joc(uri) nu au putut fi verificate"));
});

test("steamMetadataEmbeds: game-size extrage dimensiunea din cerinte, altfel mesaj de indisponibilitate", () => {
  const load = (html: string) => cheerio.load(String(html || ""));
  const withSize = steamMetadata.buildGameSizeEmbed("q", 1, {
    name: "Joc",
    pc_requirements: { minimum: "<p>Storage: 50 GB available space</p>" }
  }, load, { size: "1.2 GB", title: "Update 4", publishedAt: null, sourceUrl: null });
  assert.ok(requiredText(withSize.fields?.[0]?.value).includes("50 GB"));
  assert.ok(requiredText(withSize.fields?.[1]?.value).includes("1.2 GB"));

  const unavailable = steamMetadata.buildGameSizeEmbed("q", 1, { name: "Joc" }, load);
  assert.equal(unavailable.fields?.[0]?.value, "indisponibil");
  assert.equal(unavailable.fields?.[1]?.value, "indisponibil");
});

test("steamMetadataEmbeds: HTML-ul real Steam da o cerinta pe linie, iar dimensiunea se opreste la GB", () => {
  const load = (html: string) => cheerio.load(String(html || ""));
  const section = (title: string) => `<strong>${title}:</strong><br><ul class="bb_ul"><li>Requires a 64-bit processor and operating system<br></li><li><strong>OS:</strong> Windows 10<br></li><li><strong>Storage:</strong> 60 GB available space<br></li><li><strong>Sound Card:</strong> Windows Compatible Audio Device<br></li><li><strong>Additional Notes:</strong> </li></ul>`;
  const details = { name: "ELDEN RING", pc_requirements: { minimum: section("Minimum"), recommended: section("Recommended") } };
  assert.equal(steamMetadata.buildGameSizeEmbed("q", 1, details, load).fields?.[0]?.value, "Aproximativ **60 GB**");
  assert.equal(steamMetadata.buildSystemRequirementsEmbed("q", 1, details, load).fields?.[0]?.value, [
    "Requires a 64-bit processor and operating system",
    "OS: Windows 10",
    "Storage: 60 GB available space",
    "Sound Card: Windows Compatible Audio Device"
  ].join("\n"));
});

test("co-op numeste si modurile pe care Steam le da generic sau doar in LAN", () => {
  const modes = (...names: string[]) => comparison.buildCoopEmbed("q", 1, { name: "Joc", categories: names.map(description => ({ description })) }).description;
  assert.equal(modes("Single-player", "Multi-player", "Co-op"), "Single-player, Co-op (Steam nu precizeaza daca este online sau local)", "Monster Hunter: World");
  assert.equal(modes("Single-player", "Co-op", "Online Co-op", "LAN Co-op"), "Single-player, Online co-op, LAN co-op");
  assert.equal(modes("Multi-player", "Cross-Platform Multiplayer"), "Multiplayer", "Counter-Strike 2");
});

test("titlurile foarte lungi raman in limitele Discord", () => {
  const long = "Joc cu nume lung ".repeat(40);
  const offers = Array.from({ length: 10 }, (_unused, index) => ({
    title: `${index} ${long}`, salePrice: "10", normalPrice: "40", store: "Steam", link: `https://store.steampowered.com/app/${index}`,
    savings: 75, endsAt: new Date(Date.now() + 86_400_000)
  }));
  const price = (value: unknown, currency?: string | null): string => `${requiredText(value)} ${currency ?? ""}`;
  const best = deals.buildBestDealsEmbed(offers, 50, "EUR", 10, price);
  assert.equal(best.fields?.length, 10);
  assert.ok(embedCharCost(best) <= 6000, `lista are ${embedCharCost(best)} caractere`);
  assert.ok(comparison.buildCrossplayEmbed("q", 1, { ...steamDetails, name: long }).title.length <= 256);
  assert.ok(steamMetadata.buildGameSizeEmbed("q", 1, { ...steamDetails, name: long }, cheerio.load).title.length <= 256);
});

test("numericPrice returneaza null pentru siruri goale sau doar spatii", () => {
  assert.equal(numericPrice(""), null);
  assert.equal(numericPrice("   "), null);
  assert.equal(numericPrice("0"), 0);
  assert.equal(numericPrice("12,50"), 12.5);
});
