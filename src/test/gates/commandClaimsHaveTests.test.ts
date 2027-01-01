import test from "node:test";
import assert from "node:assert/strict";

import { COMMAND_CATALOG_HELP } from "../../features/command-catalog/commandCatalog.js";
import { COMMAND_CLAIM_EVIDENCE } from "./commandClaimEvidence.js";
import { calls, loadModulesUnder } from "./sourceStructureQueries.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

function claimsOf(entry: { description: string; notes?: readonly string[] }): string[] {
  return [entry.description, ...(entry.notes ?? [])].flatMap(text => text.split(/(?<=\.\)?)\s+(?=[A-Z])/)).filter(Boolean);
}

function readTestTitles(): Map<string, number> {
  const titles = new Map<string, number>();
  for (const module of loadModulesUnder(["test"], file => file.endsWith(".test.ts"))) {
    for (const { callee, args } of calls(module)) {
      if (callee !== "test" || !args[0]?.startsWith("\"") || (args.length > 2 && itemAt(args, 1).includes("skip"))) continue;
      const title = requiredText(JSON.parse(args[0]));
      titles.set(title, (titles.get(title) ?? 0) + 1);
    }
  }
  return titles;
}

test("fiecare propozitie din descrierea unei comenzi are cel putin un test declarat", () => {
  const promised = Object.fromEntries(COMMAND_CATALOG_HELP.map(entry => [entry.command, claimsOf(entry)]));
  const proven = Object.fromEntries(Object.entries(COMMAND_CLAIM_EVIDENCE).map(([command, claims]) => [command, claims.map(([claim]) => claim)]));
  assert.deepEqual(proven, promised, "o descriere noua sau schimbata cere un test care o dovedeste, trecut in commandClaimEvidence.ts");

  for (const [command, claims] of Object.entries(COMMAND_CLAIM_EVIDENCE)) {
    for (const [claim, ...titles] of claims) assert.ok(titles.length > 0, `${command}: fara test pentru „${claim}”`);
  }
});

test("fiecare test declarat ca dovada exista, o singura data, si nu este sarit", () => {
  const titles = readTestTitles();
  assert.ok(titles.size > 3000, "cititorul de titluri nu mai recunoaste testele");
  for (const [command, claims] of Object.entries(COMMAND_CLAIM_EVIDENCE)) {
    for (const title of claims.flatMap(([, ...evidence]) => evidence)) {
      assert.equal(titles.get(title) ?? 0, 1, `${command}: testul „${title}” a fost redenumit, sters, sarit sau dublat`);
    }
  }
});
