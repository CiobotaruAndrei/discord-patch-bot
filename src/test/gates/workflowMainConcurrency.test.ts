import test from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import path from "node:path";
import { itemAt } from "../itemAt.js";

const CARRIAGE_RETURN = String.fromCharCode(13);
const WORKFLOW_DIR = path.join(process.cwd(), "..", ".github", "workflows");
const PER_COMMIT_GROUP = "github.sha";

function readWorkflow(file: string): string {
  return fs.readFileSync(path.join(WORKFLOW_DIR, file), "utf8").split(CARRIAGE_RETURN).join("");
}

function concurrencyGroup(workflow: string): string {
  const match = /^concurrency:\n {2}group: (.+)$/m.exec(workflow);
  return match ? itemAt(match, 1) : "";
}

function runsOnMainPush(workflow: string): boolean {
  return /^ {2}push:\n {4}branches:\n(?: {6}- .+\n)*? {6}- main$/m.test(workflow);
}

test("workflow-urile care ruleaza pe push in main au grup de concurenta per commit", () => {
  const files = fs.readdirSync(WORKFLOW_DIR).filter(file => file.endsWith(".yml")).sort();
  const onMain = files.filter(file => runsOnMainPush(readWorkflow(file)) && concurrencyGroup(readWorkflow(file)) !== "");
  assert.ok(onMain.includes("ci.yml"), "CI ruleaza pe main si are grup de concurenta");
  for (const file of onMain) {
    assert.ok(concurrencyGroup(readWorkflow(file)).includes(PER_COMMIT_GROUP),
      `${file}: merge-urile rapide in main anulau rularea din coada; badge-ul CI arata "failing" desi codul trecea`);
  }
});

test("pe PR-uri, un push nou inlocuieste in continuare rularea veche", () => {
  const ci = readWorkflow("ci.yml");
  assert.match(ci, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  assert.ok(concurrencyGroup(ci).includes("github.ref"), "pe PR grupul ramane pe ramura, ca rularea veche sa fie anulata");
});
