import test from "node:test";
import assert from "node:assert/strict";

import { dateOrNull, isRecord, jsonRecord, listOf, memberOf, numberOrNull, recordOf, recordsIn, textOf, textOrNull, isOneOf } from "../shared/unknownValues.js";

test("cititorii de valori necunoscute resping forma gresita in loc sa o lase mai departe", () => {
  assert.equal(isRecord([]), false);
  assert.equal(isRecord(null), false);
  assert.deepEqual(recordOf("x"), {});
  assert.deepEqual(listOf({ length: 1 }), []);
  assert.deepEqual(recordsIn([{ a: 1 }, null, "x", [1]]), [{ a: 1 }]);
  assert.equal(textOf(5, "implicit"), "implicit");
  assert.equal(textOrNull(5), null);
  assert.equal(numberOrNull("5"), null);
  assert.equal(numberOrNull(Number.NaN), null);
  assert.equal(memberOf(["a", "b"], "c"), null);
  assert.equal(memberOf(["a", "b"], "b"), "b");
});

test("dateOrNull accepta date reale si text ISO, dar nu inventeaza 1970 din null", () => {
  assert.equal(dateOrNull(null), null);
  assert.equal(dateOrNull(new Date("gresit")), null);
  assert.equal(dateOrNull("gresit"), null);
  assert.equal(dateOrNull("2026-01-02T00:00:00.000Z")?.toISOString(), "2026-01-02T00:00:00.000Z");
});

test("jsonRecord arunca pentru JSON valid care nu e obiect", () => {
  assert.deepEqual(jsonRecord('{"a":1}'), { a: 1 });
  assert.throws(() => jsonRecord("[1]"), TypeError);
});

test("isOneOf ingusteaza doar la valorile din lista si respinge orice alt tip", () => {
  const stages = ["observe", "contain"] as const;
  const value: unknown = "contain";
  assert.equal(isOneOf(stages, value), true);
  if (isOneOf(stages, value)) {
    const stage: "observe" | "contain" = value;
    assert.equal(stage, "contain");
  }
  assert.equal(isOneOf(stages, "CONTAIN"), false, "comparatia e exacta, fara normalizare ascunsa");
  assert.equal(isOneOf(stages, null), false);
  assert.equal(isOneOf([1, 7, 30] as const, 7), true);
  assert.equal(isOneOf([1, 7, 30] as const, "7"), false, "un numar scris ca text nu trece drept prag");
});
