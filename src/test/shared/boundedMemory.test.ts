import test from "node:test";
import assert from "node:assert/strict";
import { rememberBounded } from "../../shared/boundedMemory.js";

test("memoria limitata uita doar cele mai vechi intrari, nu pe toate", () => {
  const memory = new Set<string>();
  for (const id of ["a", "b", "c", "d"]) rememberBounded(memory, id, 3);
  assert.deepEqual([...memory], ["b", "c", "d"]);
  rememberBounded(memory, "b", 3);
  rememberBounded(memory, "e", 3);
  assert.deepEqual([...memory], ["d", "b", "e"], "o intrare revazuta devine cea mai noua");
});
