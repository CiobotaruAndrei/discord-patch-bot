import test from "node:test";
import assert from "node:assert/strict";
import { Double, Int32, Long, ObjectId } from "mongodb";

import { describeValue, numberFrom, textFrom } from "../../shared/plainValues.js";
import { errorMessage } from "../../shared/errors.js";
import { requiredNumber, requiredText } from "../requiredValues.js";

test("o valoare care lipseste sau nu are text propriu nu ajunge niciodata scrisa ca undefined sau [object Object]", () => {
  for (const value of [undefined, null, {}, { id: 1 }, () => 1, Symbol("x"), new Date(Number.NaN)]) assert.equal(textFrom(value), "");
});

test("textul pastreaza valorile simple si pe cele care stiu sa se scrie", () => {
  const id = new ObjectId();
  assert.deepEqual(
    [textFrom("a"), textFrom(0), textFrom(5n), textFrom(false), textFrom(id), textFrom(Buffer.from("octeti")), textFrom(new Date(0)), textFrom(["a", 1])],
    ["a", "0", "5", "false", id.toHexString(), "octeti", "1970-01-01T00:00:00.000Z", "a,1"]
  );
});

test("o valoare care lipseste nu devine numarul zero", () => {
  for (const value of [undefined, null, "", "  ", {}, [], true, "12a"]) assert.ok(Number.isNaN(numberFrom(value)));
  assert.deepEqual([numberFrom("12.5"), numberFrom(3), numberFrom(7n), numberFrom(new Date(9)), numberFrom(new Long(4)), numberFrom(new Int32(6)), numberFrom(new Double(1.5))], [12.5, 3, 7, 9, 4, 6, 1.5]);
});

test("descrierea spune ce s-a primit, inclusiv cand lipseste", () => {
  assert.deepEqual(
    [describeValue(undefined), describeValue(null), describeValue({ cod: 1, mesaj: "x" }), describeValue(""), describeValue(() => 1)],
    ["undefined", "null", "{cod, mesaj}", "", "function"]
  );
  assert.equal(errorMessage({ cod: 1 }), "{cod}");
});

test("valorile cerute de teste opresc testul cand lipsesc", () => {
  assert.equal(requiredText(5), "5");
  assert.equal(requiredText(""), "");
  assert.equal(requiredNumber("5"), 5);
  assert.throws(() => requiredText(undefined), /astepta un text, nu undefined/);
  assert.throws(() => requiredNumber(null), /astepta un numar, nu null/);
});
