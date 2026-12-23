import test from "node:test";
import assert from "node:assert/strict";

import { runChecks } from "../../scripts/run-checks.js";

import type { GateOutcome } from "../../scripts/run-gates.js";

const outcome = (code: number): GateOutcome => ({ name: "exemplu", code, output: "", durationMs: 1 });

test("verificarea completa pica daca pica fie un gate, fie suita", async t => {
  t.mock.method(console, "log", () => undefined);
  t.mock.method(console, "error", () => undefined);
  for (const [gateCode, testCode, expected] of [[0, 0, 0], [1, 0, 1], [0, 1, 1], [1, 7, 1]] as const) {
    assert.equal(await runChecks(async () => [outcome(gateCode)], async () => testCode), expected);
  }
});

test("gate-urile si suita pornesc impreuna, nu una dupa alta", async t => {
  t.mock.method(console, "log", () => undefined);
  let startTests = (): void => undefined;
  const testsStarted = new Promise<void>(resolve => { startTests = resolve; });
  const code = await runChecks(
    async () => { await testsStarted; return [outcome(0)]; },
    async () => { startTests(); return 0; }
  );
  assert.equal(code, 0);
});
