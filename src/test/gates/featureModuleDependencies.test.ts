import test from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";

import { importedModules, loadModulesUnder } from "./sourceStructureQueries.js";

const SECURITY_MODULES: readonly string[] = [
  "account-security", "ad-protection", "admin-access", "anti-raid", "approval-requests", "channel-lock", "mass-moderation",
  "moderation-guard", "permission-delegation", "protected-resources", "protection-settings", "security-alerts",
  "security-overview", "server-structure", "threat-inspection", "webhook-guard"
];

const KNOWN_MUTUAL_DEPENDENCIES: readonly string[] = [
  "admin-access <-> admin-records",
  "admin-records <-> guild-config",
  "admin-records <-> notifications",
  "command-handlers <-> command-registry",
  "command-handlers <-> notifications",
  "guild-config <-> notifications",
  "guild-config <-> youtube",
  "notifications <-> personal-alerts",
  "notifications <-> player-count",
  "notifications <-> youtube"
];

function featureGraph(): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  for (const query of loadModulesUnder(["features"])) {
    const owner = query.relativePath.split("/")[1];
    const targets = graph.get(owner) ?? new Set<string>();
    graph.set(owner, targets);
    for (const specifier of importedModules(query).filter(name => name.startsWith("."))) {
      const [layer, feature] = path.posix.join(path.posix.dirname(query.relativePath), specifier).split("/");
      if (layer === "features" && feature !== owner) targets.add(feature);
    }
  }
  return graph;
}

function reaches(graph: ReadonlyMap<string, ReadonlySet<string>>, from: string, to: string): boolean {
  const seen = new Set<string>();
  const queue = [...graph.get(from) ?? []];
  while (queue.length > 0) {
    const current = queue.pop();
    if (current === undefined || seen.has(current)) continue;
    if (current === to) return true;
    seen.add(current);
    queue.push(...graph.get(current) ?? []);
  }
  return false;
}

test("modulele de securitate nu depind circular unul de altul", () => {
  const graph = featureGraph();
  const missing = SECURITY_MODULES.filter(name => !graph.has(name));
  assert.deepEqual(missing, [], "un modul redenumit iese de sub verificare daca lista ramane in urma");

  const security = new Map(SECURITY_MODULES.map(name =>
    [name, new Set([...graph.get(name) ?? []].filter(target => SECURITY_MODULES.includes(target)))]));
  assert.deepEqual(
    SECURITY_MODULES.filter(name => reaches(security, name, name)),
    [],
    "un cerc intre module inseamna ca niciunul nu se mai poate schimba singur; codul comun merge la modulul de baza"
  );
});

test("modulele care se importa reciproc sunt doar cele cunoscute, iar lista poate doar sa scada", () => {
  const graph = featureGraph();
  const mutual = [...graph].flatMap(([name, targets]) =>
    [...targets].filter(target => name < target && graph.get(target)?.has(name) === true).map(target => `${name} <-> ${target}`));
  assert.deepEqual(mutual.sort(), [...KNOWN_MUTUAL_DEPENDENCIES]);
});

test("folderul comun command-security nu reapare", () => {
  assert.equal(featureGraph().has("command-security"), false, "un modul nou de securitate primeste folderul lui, nu un subfolder comun");
});
