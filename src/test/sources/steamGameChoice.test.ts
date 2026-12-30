import assert from "node:assert/strict";
import test from "node:test";

import { chooseBestSteamMatch } from "../../sources/steam/steamGameChoice.js";

function chosen(query: string, names: readonly string[], type = "app"): string | null {
  const items = names.map((name, index) => ({ id: index + 1, name, type }));
  return chooseBestSteamMatch(items, query, { forceGameOnly: true })?.name ?? null;
}

const STEAM_ANSWERS: ReadonlyArray<{ query: string; names: readonly string[]; expected: string | null }> = [
  { query: "witcher 3", names: ["The Witcher 3: Wild Hunt — Remastered", "The Witcher 3: Wild Hunt — Remastered Soundtrack", "The Witcher 3 REDkit"], expected: "The Witcher 3: Wild Hunt — Remastered" },
  { query: "skyrim", names: ["The Elder Scrolls V: Skyrim Special Edition", "The Elder Scrolls V: Skyrim VR", "Skyrim Script Extender (SKSE)"], expected: "The Elder Scrolls V: Skyrim Special Edition" },
  { query: "ori", names: ["The Seven Deadly Sins: Origin", "Ori and the Will of the Wisps", "Life Origins"], expected: "Ori and the Will of the Wisps" },
  { query: "gothic", names: ["Gothic 1 Remake", "Gothic II: Gold Edition", "Gothic Clicker"], expected: "Gothic 1 Remake" },
  { query: "stalker 2", names: ["S.T.A.L.K.E.R. 2: Heart of Chornobyl", "S.T.A.L.K.E.R. 2: Cost of Hope"], expected: "S.T.A.L.K.E.R. 2: Heart of Chornobyl" },
  { query: "grand theft auto vi", names: ["Grand Theft Auto: Vice City – The Definitive Edition"], expected: null },
  { query: "half life 3", names: ["Half-Life: A Place in the West - Chapter 3"], expected: null },
  { query: "portal 3", names: ["Three Bridges - Portal Defence", "Royal Roads 3 Portal"], expected: null },
  { query: "resident evil 10", names: ["Resident Evil 4 Weapon Exclusive Upgrade Ticket x5 (A)", "Resident Evil 4"], expected: null },
  { query: "ac shadows", names: ["Shadows on the Vatican - Act II: Wrath", "Shadows Across The Sun"], expected: null },
  { query: "final fantasy 7", names: ["FINAL FANTASY VII REBIRTH", "FINAL FANTASY VII"], expected: "FINAL FANTASY VII" },
  { query: "gta 5", names: ["Grand Theft Auto V Enhanced"], expected: "Grand Theft Auto V Enhanced" },
  { query: "cod mw4", names: ["Call of Duty®: Modern Warfare® 4"], expected: "Call of Duty®: Modern Warfare® 4" },
  { query: "tf2", names: ["Team Fortress 2"], expected: "Team Fortress 2" },
  { query: "jackbox 9", names: ["The Jackbox Party Pack 9"], expected: "The Jackbox Party Pack 9" },
  { query: "civ 6", names: ["Sid Meier’s Civilization® VI", "Sid Meier's Civilization® VI: Gathering Storm"], expected: "Sid Meier’s Civilization® VI" },
  { query: "x-com 2", names: ["XCOM® 2", "XCOM 2: War of the Chosen"], expected: "XCOM® 2" },
  { query: "x-com", names: ["XCOM: Enemy Unknown"], expected: "XCOM: Enemy Unknown" },
  { query: "x-com enemy", names: ["XCOM: Enemy Unknown"], expected: "XCOM: Enemy Unknown" },
  { query: "xcom enemy", names: ["X-COM: Enemy Unknown"], expected: "X-COM: Enemy Unknown" },
  { query: "v rising", names: ["V Rising"], expected: "V Rising" },
  { query: "mega man x", names: ["Mega Man 11", "Mega Man X Legacy Collection"], expected: "Mega Man X Legacy Collection" },
  { query: "spiderman", names: ["Marvel's Spider-Man 2"], expected: "Marvel's Spider-Man 2" },
  { query: "half-life", names: ["Half-Life 2", "Half-Life", "Half-Life: Alyx"], expected: "Half-Life" },
  { query: "control", names: ["CONTROL Resonant", "CONTROL Ultimate Edition"], expected: "CONTROL Ultimate Edition" },
  { query: "ведьмак 3", names: ["The Witcher 3: Wild Hunt — Remastered"], expected: "The Witcher 3: Wild Hunt — Remastered" },
  { query: "ghost of tsushima", names: ["Ghost of Tsushima: Legends Demo", "Ghost of Tsushima DIRECTOR'S CUT"], expected: "Ghost of Tsushima DIRECTOR'S CUT" },
  { query: "frostpunk soundtrack", names: ["Frostpunk", "Frostpunk Original Soundtrack"], expected: "Frostpunk Original Soundtrack" },
  { query: "democracy", names: ["Democracy 4"], expected: "Democracy 4" },
  { query: "", names: ["Hades"], expected: null }
];

for (const { query, names, expected } of STEAM_ANSWERS) {
  test(`cautarea Steam "${query}" alege ${expected ?? "niciun joc"}`, () => {
    assert.equal(chosen(query, names), expected);
  });
}

test("un DLC sau o coloana sonora nu tine locul jocului", () => {
  assert.equal(chosen("hades", ["Hades Soundtrack"], "music"), null);
  assert.equal(chosen("elden ring", ["Elden Ring - Shadow of the Erdtree"], "dlc"), null);
});
