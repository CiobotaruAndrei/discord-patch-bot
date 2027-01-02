import { callMethod } from "../shared/objectMethods.js";
import { recordOf } from "../shared/unknownValues.js";
import test from "node:test";
import assert from "node:assert/strict";
import type { SystemTimes } from "../infra/mongo/systemState.js";

import { createSystemState } from "../infra/mongo/systemState.js";
import { itemAt } from "./itemAt.js";
type SystemStateContext = Parameters<typeof createSystemState>[0];

type SystemTimesKey = keyof SystemTimes;
type SystemUpdate = { $set: Record<string, unknown> };
type SaveSystemTime = (key: SystemTimesKey, value: number) => Promise<void>;
type SystemStateRuntime = { saveSystemTime: SaveSystemTime };
type SystemStateTarget = SystemStateContext & Partial<SystemStateRuntime>;

function makeTarget() {
  const writes: SystemUpdate[] = [];
  const target: SystemStateTarget = {
    SystemModel: {
      findByIdAndUpdate(_id: string, update: Record<string, unknown>) {
        writes.push({ $set: recordOf(update.$set) });
        return Promise.resolve(null);
      },
      findOneAndUpdate() {

        return { lean: async () => ({ _id: "system_state", executionTimes: { all: 1, single: 1, reduceri: 1 } }) };
      },
      findById: () => ({ lean: async () => ({ _id: "system_state", executionTimes: { all: 1, single: 1, reduceri: 1 } }) })
    }
  };
  const runtime = createSystemState(target);
  return { runtime, writes };
}

test("saveSystemTime writes a single dot-path field, not the whole executionTimes object", async () => {
  const { runtime, writes } = makeTarget();

  await runtime.saveSystemTime("single", 4321);

  assert.equal(writes.length, 1);
  const setDoc = itemAt(writes, 0).$set;
  assert.ok(setDoc, "expected a $set operator");
  assert.equal(setDoc["executionTimes.single"], 4321,
    "must target the dot-path so other keys are untouched");

  assert.equal(setDoc.executionTimes, undefined,
    "must not write the entire executionTimes object");
});

test("saveSystemTime ignores unknown keys and non-positive numbers", async () => {
  const { runtime, writes } = makeTarget();

  await callMethod(runtime, "saveSystemTime", "bogus", 100);
  await runtime.saveSystemTime("single", 0);
  await runtime.saveSystemTime("single", -10);
  await runtime.saveSystemTime("single", Number.NaN);
  await runtime.saveSystemTime("single", Number.POSITIVE_INFINITY);

  assert.equal(writes.length, 0,
    "invalid key or non-positive/non-finite value must not produce a Mongo write");
});

test("saveSystemTime accepts the three real keys", async () => {
  const { runtime, writes } = makeTarget();

  await runtime.saveSystemTime("all", 35000);
  await runtime.saveSystemTime("single", 2000);
  await runtime.saveSystemTime("reduceri", 10000);

  assert.equal(writes.length, 3);
  assert.equal(itemAt(writes, 0).$set["executionTimes.all"], 35000);
  assert.equal(itemAt(writes, 1).$set["executionTimes.single"], 2000);
  assert.equal(itemAt(writes, 2).$set["executionTimes.reduceri"], 10000);
});

