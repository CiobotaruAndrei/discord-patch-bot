import test from "node:test";
import assert from "node:assert/strict";

import { calls, catchClauses, loadModulesUnder } from "./sourceStructureQueries.js";

const HANDLERS = ["features", "command-handlers"];
const PUBLIC_ONLY = new Set([
  "autocompleteInteractionHandler.ts", "dealScoreInteractionHandler.ts", "dlcInteractionHandler.ts", "fallbackInteractionHandler.ts",
  "gameInfoInteractionHandler.ts", "gameOverviewInteractionHandler.ts", "helpInteractionHandler.ts", "latestInteractionHandler.ts",
  "playerCountAnalyticsHandler.ts", "priceCheckInteractionHandler.ts", "simpleCommandsHandler.ts", "suggestCommandInteractionHandler.ts"
]);
const REPORTS_ERROR = ["errorDetail", "formatUserError"];
const REPLIES = ["safeEdit", "reply", "followUp"];

function lastSegment(callee: string): string {
  return callee.split(".").at(-1) ?? "";
}

test("o comanda administrativa esuata ajunge in audit ca eroare, nu ca acces reusit", () => {
  const silent = loadModulesUnder(HANDLERS)
    .filter(query => !query.relativePath.includes("/latest/") && !PUBLIC_ONLY.has(query.relativePath.split("/").at(-1) ?? ""))
    .filter(query => catchClauses(query).some(clause => {
      const invoked = clause.calls.map(lastSegment);
      return clause.returns
        && invoked.some(name => REPORTS_ERROR.includes(name))
        && !invoked.includes("handledCommandError");
    }))
    .map(query => query.relativePath);
  assert.deepEqual(silent, [], "handler-ul raspunde cu eroare, dar garda ar scrie Access granted.");
});

test("raspunsurile catre utilizator nu contin stack-ul erorii", () => {
  const leaking = loadModulesUnder(HANDLERS)
    .filter(query => calls(query).some(call =>
      REPLIES.includes(lastSegment(call.callee)) && call.args.some(argument => argument.includes("${errorDetail("))))
    .map(query => query.relativePath);
  assert.deepEqual(leaking, []);
});
