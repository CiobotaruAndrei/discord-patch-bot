import test from "node:test";
import assert from "node:assert/strict";

import { parseNonNegativePrice, parseNumericPrice } from "../../shared/priceParsing.js";

test("parseNumericPrice parseaza numere si siruri finite, respinge gol/NaN", () => {
  assert.equal(parseNumericPrice(9.99), 9.99);
  assert.equal(parseNumericPrice("12,50"), 12.5);
  assert.equal(parseNumericPrice("-5"), -5);
  assert.equal(parseNumericPrice("  "), null);
  assert.equal(parseNumericPrice(Number.NaN), null);
});

test("parseNonNegativePrice respinge valorile negative fara sa le transforme in pozitive", () => {
  assert.equal(parseNonNegativePrice("-5"), null);
  assert.equal(parseNonNegativePrice(" -9,99 "), null);
  assert.equal(parseNonNegativePrice(-1), null);
  assert.equal(parseNonNegativePrice("$9.99"), 9.99);
  assert.equal(parseNonNegativePrice("19,50 EUR"), 19.5);
  assert.equal(parseNonNegativePrice(0), 0);
  assert.equal(parseNonNegativePrice(""), null);
});
