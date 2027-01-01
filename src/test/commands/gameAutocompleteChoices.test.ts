import test from "node:test";
import assert from "node:assert/strict";
import { buildGameChoices } from "../../features/autocomplete/commands/gameAutocompleteChoices.js";
import { createGameLookupCache } from "../../features/command-presentation/gameLookupCache.js";
import { scoreTitleSuggestion } from "../../shared/gameTitleMatching.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

test("autocomplete tie-break e ordinal (uppercase inaintea lowercase), nu locale", () => {

  const games = [
    { key: "k1", name: "banana" },
    { key: "k2", name: "Apple" },
    { key: "k3", name: "Cherry" }
  ];
  const choices = buildGameChoices(games, "", false);
  const order = choices.map(c => c.name.split(" ")[0]);

  assert.deepEqual(order, ["Apple", "Cherry", "banana"],
    "tie-break trebuie sa fie ordinal pe codepoints, NU localeCompare");
});

test("autocomplete: scor mai mare castiga inaintea tie-break-ului pe nume", () => {
  const games = [
    { key: "zzz", name: "zzz exact match target" },
    { key: "cs2", name: "Counter-Strike 2", aliases: ["cs2match"] }
  ];

  const choices = buildGameChoices(games, "cs2", false);
  assert.ok(choices.length >= 1);
  assert.match(itemAt(choices, 0).name, /Counter-Strike 2/, "match-ul cu scor mare e primul");
});

test("autocomplete: value=key default, value=name cand useNameAsValue", () => {
  const games = [{ key: "cs2", name: "Counter-Strike 2" }];
  const byKey = buildGameChoices(games, "cs", false);
  assert.equal(itemAt(byKey, 0).value, "cs2");
  const byName = buildGameChoices(games, "cs", true);
  assert.equal(itemAt(byName, 0).value, "Counter-Strike 2");
});

test("autocomplete: cel mult 25 de optiuni, limita Discord", () => {
  const games = Array.from({ length: 50 }, (_, i) => ({ key: `g${i}`, name: `Game ${i}` }));
  const choices = buildGameChoices(games, "", false);
  assert.equal(choices.length, 25);
});

test("autocomplete: ordinea e deterministica intre rulari identice", () => {
  const games = [
    { key: "a", name: "Alpha" },
    { key: "b", name: "alpha" },
    { key: "c", name: "ALPHA" }
  ];
  const run1 = buildGameChoices(games, "", false).map(c => c.value);
  const run2 = buildGameChoices(games, "", false).map(c => c.value);
  assert.deepEqual(run1, run2, "acelasi input → aceeasi ordine de fiecare data");

  const order = buildGameChoices(games, "", false).map(c => c.name.split(" ")[0]);
  assert.equal(order[0], "ALPHA", "ALPHA (toate uppercase) ordinal primul");
});

const CATALOG = [
  { key: "cs2", name: "Counter-Strike 2", aliases: ["csgo"] },
  { key: "bg3", name: "Baldur's Gate 3" },
  { key: "poe2", name: "Path of Exile 2" },
  { key: "pokemon", name: "Pokémon Unite™" },
  { key: "elden-ring", name: "Elden Ring" }
];

function firstChoice(input: string): string | undefined {
  return buildGameChoices(CATALOG, input, false)[0]?.value;
}

test("autocomplete ignora punctuatia, diacriticele si spatiile, ca restul comenzilor", () => {
  assert.equal(firstChoice("counter strike 2"), "cs2");
  assert.equal(firstChoice("counterstr"), "cs2");
  assert.equal(firstChoice("baldurs gate"), "bg3");
  assert.equal(firstChoice("gate 3"), "bg3");
  assert.equal(firstChoice("pokemon uni"), "pokemon");
  assert.equal(firstChoice("exile pa"), "poe2");
  assert.equal(firstChoice("elden_ring"), "elden-ring");
  assert.equal(firstChoice("xyz"), undefined);
  assert.equal(firstChoice("!!"), undefined);
});

test("scorul sugestiilor: identic > incepe cu > cuvinte > contine > nimic", () => {
  assert.equal(scoreTitleSuggestion("cs2", "CS2"), 5);
  assert.equal(scoreTitleSuggestion("counter", "Counter-Strike 2"), 4);
  assert.equal(scoreTitleSuggestion("strike 2", "Counter-Strike 2"), 3);
  assert.equal(scoreTitleSuggestion("trike", "Counter-Strike 2"), 2);
  assert.equal(scoreTitleSuggestion("xyz", "Counter-Strike 2"), 0);
});

test("ce arata autocomplete ca titlu identic este gasit si de comanda, fara sugestie", () => {
  const { findGameAndSuggestion } = createGameLookupCache({ MAX_FUZZY_SEARCH_INPUT: 100 });
  for (const [typed, key] of [["Baldurs Gate 3", "bg3"], ["counter strike: 2", "cs2"], ["pokemon unite", "pokemon"], ["CSGO", "cs2"]]) {
    const result = findGameAndSuggestion(typed, CATALOG);
    assert.equal(result.game?.key, key, requiredText(typed));
    assert.equal(result.suggestion, null);
  }
});
