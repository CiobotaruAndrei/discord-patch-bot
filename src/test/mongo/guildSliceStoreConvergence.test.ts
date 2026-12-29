import test from "node:test";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";

import { createGuildDomainSliceStore } from "../../shared/guildDomainSliceStore.js";
import type { GuildSliceModel, SliceDoc } from "../../shared/guildDomainSliceStore.js";

const FIELDS = ["moderationTimeouts", "warnBanLimit"] as const;

type Recorded = { order: string[]; legacy: Record<string, unknown>; dedicated: Record<string, unknown> };

function model(name: string, state: Recorded, store: Record<string, unknown>, failing = false): GuildSliceModel {
  return {
    findOne: () => ({ lean: async () => (Object.keys(store).length > 0 ? store : null) as SliceDoc }),
    findOneAndUpdate: async (_filter, update) => {
      state.order.push(`${name}.findOneAndUpdate`);
      if (failing) throw new Error(`${name} a picat`);
      Object.assign(store, valueAt(update, "$set") ?? {});
      return store;
    },
    updateOne: async (_filter, update) => {
      state.order.push(`${name}.updateOne`);
      if (failing) throw new Error(`${name} a picat`);
      Object.assign(store, valueAt(update, "$set") ?? {});
      return { matchedCount: 1, modifiedCount: 1 };
    },
    updateMany: async () => {
      state.order.push(`${name}.updateMany`);
      if (failing) throw new Error(`${name} a picat`);
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
}

function harness(options: { legacyFails?: boolean; dedicatedFails?: boolean } = {}) {
  const state: Recorded = { order: [], legacy: {}, dedicated: {} };
  const store = createGuildDomainSliceStore(
    FIELDS,
    model("legacy", state, state.legacy, options.legacyFails),
    model("dedicated", state, state.dedicated, options.dedicatedFails)
  );
  return { store, state };
}

test("un camp de felie ajunge doar in colectia dedicata", async () => {
  const { store, state } = harness();
  await store.updateOne({ _id: "g1" }, { $set: { warnBanLimit: 3 } });
  assert.deepEqual(
    state.order,
    ["dedicated.updateOne"],
    "colectia dedicata detine campul; o scriere in documentul vechi ar reinvia exact campurile pe care migrarea le scoate"
  );
  assert.equal(state.dedicated.warnBanLimit, 3);
  assert.equal(state.legacy.warnBanLimit, undefined);
});

test("o scriere mixta se imparte: felia in colectia dedicata, restul in documentul vechi", async () => {
  const { store, state } = harness();
  await store.updateOne({ _id: "g1" }, { $set: { warnBanLimit: 3, timezone: "Europe/Bucharest" } });
  assert.deepEqual(state.order, ["dedicated.updateOne", "legacy.updateOne"]);
  assert.equal(state.dedicated.warnBanLimit, 3);
  assert.equal(state.dedicated.timezone, undefined, "documentul dedicat primeste doar campurile domeniului lui");
  assert.equal(state.legacy.timezone, "Europe/Bucharest");
  assert.equal(state.legacy.warnBanLimit, undefined);
});

test("daca scrierea in colectia dedicata pica, documentul vechi nu se atinge", async () => {
  const { store, state } = harness({ dedicatedFails: true });
  await assert.rejects(() => store.updateOne({ _id: "g1" }, { $set: { warnBanLimit: 3 } }), /dedicated a picat/);
  assert.deepEqual(state.order, ["dedicated.updateOne"]);
  assert.deepEqual(state.legacy, {}, "campul e detinut de colectia dedicata, deci un esec acolo opreste operatia");
});

test("findOneAndUpdate scrie felia in colectia dedicata si intoarce documentul ei", async () => {
  const { store, state } = harness();
  const result = await store.findOneAndUpdate({ _id: "g1" }, { $set: { warnBanLimit: 7 } });
  assert.deepEqual(state.order, ["dedicated.findOneAndUpdate"]);
  assert.equal(valueAt(result, "warnBanLimit"), 7);
});

test("copierea in bloc se face pe model, nu pe o metoda detasata", async () => {
  const state: Recorded = { order: [], legacy: {}, dedicated: {} };
  const seenThis: boolean[] = [];
  const dedicated = {
    ...model("dedicated", state, state.dedicated),
    updateMany(this: unknown) {
      seenThis.push(this !== undefined);
      state.order.push("dedicated.updateMany");
      return Promise.resolve({ matchedCount: 1, modifiedCount: 1 });
    }
  };
  const store = createGuildDomainSliceStore(FIELDS, model("legacy", state, state.legacy), dedicated);
  await store.updateMany({}, { $set: { warnBanLimit: 1 } });
  assert.deepEqual(seenThis, [true], "copia se apeleaza ca metoda pe model");
});

test("o scriere care nu atinge felia nu produce nicio scriere in copie", async () => {
  const { store, state } = harness({ dedicatedFails: true });
  await store.updateOne({ _id: "g1" }, { $set: { timezone: "Europe/Bucharest" } });
  assert.deepEqual(state.order, ["legacy.updateOne"]);
});

test("stergerea si curatarea in bloc ating doar colectia care detine campul", async () => {
  const { store, state } = harness();
  await store.updateOne({ _id: "g1" }, { $unset: { warnBanLimit: "" } });
  await store.updateMany({}, { $set: { warnBanLimit: 1 } });
  await store.updateMany({}, { $set: { timezone: "UTC" } });
  assert.deepEqual(state.order, ["dedicated.updateOne", "dedicated.updateMany", "legacy.updateMany"]);
});
