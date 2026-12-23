import test from "node:test";
import assert from "node:assert/strict";

import { emptyEvidence } from "../../scripts/typeEvidenceAnalysis.js";
import { decodeEvidence, mergeEvidence } from "../../scripts/typeEvidenceShards.js";

import type { TypeEvidence } from "../../scripts/typeEvidenceAnalysis.js";

function part(files: number, assertions: ReadonlyArray<readonly [string, number]> = []): TypeEvidence {
  return { ...emptyEvidence(), files, discovered: 3, assertions: assertions.map(([file, line]) => ({ file, line, subject: "x", detail: "y" })) };
}

test("feliile analizei de tipuri se unesc in aceeasi ordine, oricare termina prima", () => {
  const first = part(2, [["b.ts", 4], ["a.ts", 9]]);
  const second = part(1, [["a.ts", 2]]);
  const merged = mergeEvidence([first, second]);
  assert.equal(merged.files, 3);
  assert.deepEqual(merged.assertions.map(finding => `${finding.file}:${finding.line}`), ["a.ts:2", "a.ts:9", "b.ts:4"]);
  assert.deepEqual(mergeEvidence([second, first]), merged);
});

test("o felie pierduta sau repetata opreste gate-ul, nu trece drept curat", () => {
  assert.throws(() => mergeEvidence([part(2)]), /2 fisiere din 3/);
  assert.throws(() => mergeEvidence([part(2), part(2)]), /4 fisiere din 3/);
});

test("rezultatul primit de la o felie este verificat inainte sa fie folosit", () => {
  const evidence = part(3, [["a.ts", 1]]);
  assert.deepEqual(decodeEvidence(structuredClone(evidence)), evidence);
  const { writes, ...withoutWrites } = evidence;
  assert.deepEqual(writes, []);
  for (const broken of [undefined, {}, withoutWrites, { ...evidence, assertions: [{ file: "a.ts" }] }]) {
    assert.throws(() => decodeEvidence(broken), /O felie a analizei/);
  }
});
