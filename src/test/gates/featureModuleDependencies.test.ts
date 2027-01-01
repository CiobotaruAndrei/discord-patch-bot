import test from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";

import { importedModules, loadModulesUnder } from "./sourceStructureQueries.js";
import { itemAt } from "../itemAt.js";

const SECURITY_MODULES: readonly string[] = [
  "account-security", "ad-protection", "admin-access", "anti-raid", "approval-requests", "channel-lock", "mass-moderation",
  "moderation-guard", "permission-delegation", "protected-resources", "protection-settings", "security-alerts",
  "security-overview", "server-structure", "threat-inspection", "webhook-guard"
];

function moduleOf(relativePath: string): string | null {
  const [layer, feature, folder] = relativePath.split("/");
  if (layer !== "features" || !feature) return null;
  return folder === "commands" ? `${feature}/commands` : feature;
}

function featureGraph(): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  for (const query of loadModulesUnder(["features"])) {
    const owner = moduleOf(query.relativePath);
    if (owner === null) continue;
    const targets = graph.get(owner) ?? new Set<string>();
    graph.set(owner, targets);
    for (const specifier of importedModules(query).filter(name => name.startsWith("."))) {
      const target = moduleOf(path.posix.join(path.posix.dirname(query.relativePath), specifier));
      if (target !== null && target !== owner) targets.add(target);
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

function shortestCycle(graph: ReadonlyMap<string, ReadonlySet<string>>, start: string): string[] | null {
  const paths = [[start]];
  const seen = new Set<string>();
  for (const route of paths) {
    for (const target of graph.get(itemAt(route, route.length - 1)) ?? []) {
      if (target === start) return [...route, start];
      if (seen.has(target)) continue;
      seen.add(target);
      paths.push([...route, target]);
    }
  }
  return null;
}

test("niciun modul din features nu ajunge inapoi la el insusi, nici prin alte module", () => {
  const graph = featureGraph();
  assert.deepEqual(
    [...graph.keys()].flatMap(name => shortestCycle(graph, name)?.join(" -> ") ?? []),
    [],
    "ce folosesc doua module sta la proprietarul lui sau intr-un modul de baza; ce leaga doua module sta in cel care le foloseste pe amandoua"
  );
});

const NOTIFICATION_MODULES: readonly string[] = [
  "daily-digest", "dead-letters", "discount-notifications", "notification-cycle", "notification-delivery", "notification-outbox",
  "notification-templates", "price-alerts", "seen-items", "subscriptions", "update-notifications"
];

test("modulul notifications doar leaga celelalte module, nu tine el functii de notificare", () => {
  const graph = featureGraph();
  assert.deepEqual(
    loadModulesUnder(["features", "notifications"]).map(query => query.relativePath).sort(),
    ["index.ts", "notificationPeriodicChecks.ts", "notificationRuntimeContracts.ts"].map(file => `features/notifications/${file}`),
    "un fel nou de notificare primeste modulul lui; aici se scrie doar legarea lui la celelalte"
  );
  assert.deepEqual(NOTIFICATION_MODULES.filter(name => !graph.has(name)), [], "un modul redenumit iese de sub verificare daca lista ramane in urma");
  assert.deepEqual(
    [...graph].filter(([, targets]) => targets.has("notifications")).map(([name]) => name),
    ["command-registry"],
    "un modul care are nevoie de o parte a notificarilor o ia de la modulul ei, nu din locul care le leaga pe toate"
  );
});

test("cautarea cercurilor vede si cercurile lungi, si pe cele care trec pe langa modulul de pornire", () => {
  const graph = new Map([["a", new Set(["b"])], ["b", new Set(["c"])], ["c", new Set(["b", "d"])], ["d", new Set<string>()]]);
  assert.equal(shortestCycle(graph, "a"), null);
  assert.deepEqual(shortestCycle(graph, "b"), ["b", "c", "b"]);
  const long = new Map([["a", new Set(["b"])], ["b", new Set(["c"])], ["c", new Set(["a"])]]);
  assert.deepEqual(shortestCycle(long, "a"), ["a", "b", "c", "a"]);
});

test("folderul comun command-security nu reapare", () => {
  assert.equal(featureGraph().has("command-security"), false, "un modul nou de securitate primeste folderul lui, nu un subfolder comun");
});

test("comenzile stau langa functia lor, iar functiile nu depind de comenzi", () => {
  const graph = featureGraph();
  assert.equal(graph.has("command-handlers"), false, "o comanda noua se scrie in folderul commands al modulului ei, nu intr-un folder comun");
  const commands = [...graph.keys()].filter(name => name.endsWith("/commands"));
  assert.ok(commands.length >= 25, `doar ${commands.length} module au comenzi langa ele`);
  const reversed = [...graph].flatMap(([name, targets]) => name.endsWith("/commands") || name === "command-registry"
    ? []
    : [...targets].filter(target => target.endsWith("/commands")).map(target => `${name} -> ${target}`));
  assert.deepEqual(reversed, [], "ce foloseste si o functie, si o comanda sta in modul, nu in folderul commands");
});

test("un fisier care construieste o comanda sta in folderul commands", () => {
  const outside = loadModulesUnder(["features"], file => /(Interaction|Command|Commands)Handlers?\.ts$/.test(file) && moduleOf(file)?.endsWith("/commands") !== true)
    .map(query => query.relativePath);
  assert.deepEqual(outside, ["features/command-routing/fallbackInteractionHandler.ts"]);
});
