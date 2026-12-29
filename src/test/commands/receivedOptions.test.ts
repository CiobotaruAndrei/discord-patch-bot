import test from "node:test";
import assert from "node:assert/strict";

import { optionsOf } from "../../features/command-routing/receivedOptions.js";

test("o optiune obligatorie care lipseste opreste comanda si numeste comanda si optiunea", () => {
  const options = optionsOf({ options: { getString: () => null } }, "add price-alert");
  assert.throws(() => options.text("joc"), /\/add price-alert .* joc/);
  assert.throws(() => options.number("price"), /price/);
});

test("o optiune facultativa care lipseste este null, iar o confirmare lipsa inseamna nu", () => {
  const options = optionsOf({ options: null }, "ban", "stop anti-raid");
  assert.equal(options.textIfGiven("durata"), null);
  assert.equal(options.attachmentIfGiven("atasament"), null);
  assert.equal(options.confirmed("confirm"), false);
});

test("valorile 0 si textul gol primite de la Discord nu sunt confundate cu o optiune lipsa", () => {
  const options = optionsOf({ options: { getInteger: () => 0, getString: () => "" } }, "set maxprice", "set mode");
  assert.equal(options.integerIfGiven("value"), 0);
  assert.equal(options.textIfGiven("value"), "");
});
