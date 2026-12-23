import { spawn } from "node:child_process";

import { reportGates, runGates } from "./run-gates.js";

import type { GateOutcome } from "./run-gates.js";

const TEST_ARGUMENTS = ["--test", "--test-reporter=spec", "dist/test/**/*.test.js"];

function runTestSuite(): Promise<number> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, TEST_ARGUMENTS, { stdio: "inherit" });
    child.once("error", error => {
      console.error(error.message);
      resolve(1);
    });
    child.once("close", code => resolve(code ?? 1));
  });
}

export async function runChecks(
  gates: () => Promise<GateOutcome[]> = runGates,
  tests: () => Promise<number> = runTestSuite
): Promise<number> {
  const [outcomes, testCode] = await Promise.all([gates(), tests()]);
  const gatesPassed = reportGates(outcomes);
  if (testCode !== 0) console.error("Suita de teste a picat; detaliile sunt mai sus");
  return gatesPassed && testCode === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && process.argv[1].endsWith("run-checks.js")) process.exitCode = await runChecks();
