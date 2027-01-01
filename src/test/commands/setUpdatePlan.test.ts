import test from "node:test";
import assert from "node:assert/strict";

import { buildSetUpdatePlan, type SetPlanInteraction } from "../../features/guild-config/commands/setUpdatePlan.js";
import { requiredText } from "../requiredValues.js";

const CURRENCIES = { EUR: {}, USD: {}, RON: {} };

function makeInteraction(opts: {
  string?: Record<string, string | null>;
  integer?: Record<string, number | null>;
}): SetPlanInteraction {
  return {
    options: {
      getString: (name: string) => opts.string?.[name] ?? null,
      getInteger: (name: string) => opts.integer?.[name] ?? null
    }
  };
}

test("mode: valid seteaza notificationMode; invalid -> refuzat", () => {
  const ok = buildSetUpdatePlan("mode", makeInteraction({ string: { value: "compact" } }), CURRENCIES);
  assert.equal(ok.refused, undefined);
  assert.equal(ok.preferences.notificationMode, "compact");
  assert.deepEqual(ok.discountFilters, {});

  const bad = buildSetUpdatePlan("mode", makeInteraction({ string: { value: "weird" } }), CURRENCIES);
  assert.match(requiredText(bad.refused), /mode/);
  assert.deepEqual([bad.preferences, bad.discountFilters], [{}, {}]);
});

test("mindiscount: interval 0-100, marcat ca filter change", () => {
  const ok = buildSetUpdatePlan("mindiscount", makeInteraction({ integer: { value: 30 } }), CURRENCIES);
  assert.equal(ok.discountFilters.minDiscountPercent, 30);
  assert.deepEqual(ok.preferences, {});

  for (const bad of [-1, 101, Number.NaN]) {
    const plan = buildSetUpdatePlan("mindiscount", makeInteraction({ integer: { value: bad } }), CURRENCIES);
    assert.match(requiredText(plan.refused), /mindiscount/);
  }
});

test("maxprice: 0 dezactiveaza, valoare seteaza, out-of-range respins", () => {
  const zero = buildSetUpdatePlan("maxprice", makeInteraction({ integer: { value: 0 } }), CURRENCIES);
  assert.equal(zero.discountFilters.maxAbsolutePrice, 0);
  assert.match(zero.confirmMsg, /dezactivat/);
  assert.deepEqual(zero.preferences, {});

  const set = buildSetUpdatePlan("maxprice", makeInteraction({ integer: { value: 50 } }), CURRENCIES);
  assert.equal(set.discountFilters.maxAbsolutePrice, 50);

  const bad = buildSetUpdatePlan("maxprice", makeInteraction({ integer: { value: 10001 } }), CURRENCIES);
  assert.match(requiredText(bad.refused), /maxprice/);
});

test("free / paid: on/off -> boolean, filter change; alt input respins", () => {
  const freeOn = buildSetUpdatePlan("free", makeInteraction({ string: { value: "on" } }), CURRENCIES);
  assert.equal(freeOn.discountFilters.includeFreeGames, true);
  assert.deepEqual(freeOn.preferences, {});

  const paidOff = buildSetUpdatePlan("paid", makeInteraction({ string: { value: "off" } }), CURRENCIES);
  assert.equal(paidOff.discountFilters.includePaidDiscounts, false);
  assert.deepEqual(paidOff.preferences, {});

  const bad = buildSetUpdatePlan("free", makeInteraction({ string: { value: "maybe" } }), CURRENCIES);
  assert.match(requiredText(bad.refused), /free/);
});

test("currency: doar valute suportate, marcat ca filter change", () => {
  const ok = buildSetUpdatePlan("currency", makeInteraction({ string: { value: "USD" } }), CURRENCIES);
  assert.equal(ok.discountFilters.currency, "USD");
  assert.deepEqual(ok.preferences, {});

  const bad = buildSetUpdatePlan("currency", makeInteraction({ string: { value: "JPY" } }), CURRENCIES);
  assert.match(requiredText(bad.refused), /EUR/);
});

test("stores: reset/gol -> lista goala; tokens mapati; token necunoscut respins", () => {
  const reset = buildSetUpdatePlan("stores", makeInteraction({ string: { value: "reset" } }), CURRENCIES);
  assert.deepEqual(reset.discountFilters.enabledStores, []);
  assert.deepEqual(reset.preferences, {});

  const empty = buildSetUpdatePlan("stores", makeInteraction({ string: { value: "" } }), CURRENCIES);
  assert.deepEqual(empty.discountFilters.enabledStores, []);

  const mapped = buildSetUpdatePlan("stores", makeInteraction({ string: { value: "steam, epic games" } }), CURRENCIES);
  assert.deepEqual(mapped.discountFilters.enabledStores, ["Steam", "Epic Games"]);

  const dedup = buildSetUpdatePlan("stores", makeInteraction({ string: { value: "epic,epicgames" } }), CURRENCIES);
  assert.deepEqual(dedup.discountFilters.enabledStores, ["Epic Games"]);

  const bad = buildSetUpdatePlan("stores", makeInteraction({ string: { value: "origin" } }), CURRENCIES);
  assert.match(requiredText(bad.refused), /gog/);
});

test("subcomanda necunoscuta -> plan gol, fara confirmMsg", () => {
  const plan = buildSetUpdatePlan(null, makeInteraction({}), CURRENCIES);
  assert.deepEqual([plan.preferences, plan.discountFilters], [{}, {}]);
  assert.equal(plan.confirmMsg, "");
  assert.equal(plan.refused, undefined);
});

test("buildSetUpdatePlan respinge cheile din prototip la currency si trateaza stores cu virgule ca reset", () => {
  const planProto = buildSetUpdatePlan(
    "currency",
    { options: { getString: () => "toString", getInteger: () => null } },
    { EUR: {}, USD: {} }
  );
  assert.ok(planProto.refused);

  const planCommas = buildSetUpdatePlan(
    "stores",
    { options: { getString: () => " , , ", getInteger: () => null } },
    { EUR: {} }
  );
  assert.deepEqual(planCommas.discountFilters.enabledStores, []);
  assert.equal(planCommas.confirmMsg, "OK: Filtru store-uri resetat (toate active).");
});
