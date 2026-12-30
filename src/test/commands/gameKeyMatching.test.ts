import assert from "node:assert/strict";
import test from "node:test";

import { findGameKeys } from "../../features/command-presentation/gameKeyMatching.js";

const GAMES = [
  { key: "cs2", name: "Counter-Strike 2", aliases: ["counter strike", "cs"] },
  { key: "minecraft", name: "Minecraft", aliases: ["mc"] },
  { key: "rocket-league", name: "Rocket League", aliases: ["rl"] }
];

test("numele scris cu alte semne sau cu o singura litera gresita gaseste jocul", () => {
  for (const [text, key] of [["rocket_league", "rocket-league"], ["CS", "cs2"], ["minecaft", "minecraft"]]) {
    assert.deepEqual(findGameKeys(text, GAMES, 80), { gameKey: key, suggestionKey: null }, text);
  }
});

test("o greseala mai mare sau un nume neterminat este doar propus, iar altceva nu da nimic", () => {
  assert.deepEqual(findGameKeys("minikraft", GAMES, 80), { gameKey: null, suggestionKey: "minecraft" });
  assert.deepEqual(findGameKeys("rocket", GAMES, 80), { gameKey: null, suggestionKey: "rocket-league" });
  assert.deepEqual(findGameKeys("xyz-nope", GAMES, 80), { gameKey: null, suggestionKey: null });
  assert.deepEqual(findGameKeys("c", GAMES, 80), { gameKey: null, suggestionKey: null });
  assert.deepEqual(findGameKeys("orice", [], 80), { gameKey: null, suggestionKey: null });
});

test("textul prea lung este taiat pe caractere intregi, nu la mijlocul unui emoji", () => {
  const cut = findGameKeys("\u{1F600}".repeat(40) + "cs2", GAMES, 10);
  assert.deepEqual(cut, { gameKey: null, suggestionKey: null });
  assert.equal(findGameKeys("minecraft\u{1F600}\u{1F600}", GAMES, 9).gameKey, "minecraft");
});
