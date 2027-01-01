import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { deadCodeProblems, parseTestApi, referencedScripts, testProgramsIn } from "../../scripts/check-dead-code.js";
import { analyzeDeadCode } from "../../scripts/deadCodeAnalysis.js";

import type { DeadCodeReport } from "../../scripts/deadCodeAnalysis.js";

const CONFIG = JSON.stringify({
  compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, types: [] },
  include: ["**/*.ts"]
});

const PROJECT: Record<string, string> = {
  "tsconfig.json": CONFIG,
  "package.json": JSON.stringify({ type: "module" }),
  "main.ts": `import { createStore, type Port, type Total } from "./store.js";
import { shared } from "./barrel.js";
import face from "./face.js";
import { runGeneric } from "./generic.js";
import { createIndexed } from "./indexed.js";
import { buildAll, describe } from "./domains.js";
import { startAlerts } from "./alerts.js";
import "./startup.js";
import "./forwarding.js";
startAlerts({ logger: console.log, send: console.log, clock: Date.now, retry: () => 1, journal: 1 });
buildAll([describe("a", () => 1), describe("b", () => 2)], { x: 1, y: 2 });
createIndexed()["byText"]();
for (const name of ["first", "second"] as const) createIndexed()[name]();
const store: Port = createStore();
store.read();
face.used();
const total: Total = 1;
console.log(shared, total, runGeneric());
void import("./lazy.js").then(({ loaded }) => loaded());
`,
  "store.ts": `export interface Port { read(): number }
export type Total = number;
type Proven<T extends true> = T;
export type PortHasRead = Proven<"read" extends keyof Port ? true : false>;
const LIMIT = 3;
const FORGOTTEN = 4;
function deepest(): number { return 1; }
function middle(): number { return deepest(); }
function top(): number { return middle(); }
export function testHook(): number { return LIMIT; }
export function internalOnly(): number { return LIMIT; }
export function createStore() {
  function read(): number { return internalOnly(); }
  function reset(): number { return 0; }
  function never(): number { return 0; }
  return { read, reset, never };
}
export function swallow(): number {
  try { return 1; } catch (error) { return 2; }
}
`,
  "barrel.ts": `export { shared } from "./origin.js";\n`,
  "origin.ts": `export const shared = "x";\n`,
  "lazy.ts": `export function loaded(): void { helper(); }\nfunction helper(): void { console.log("incarcat"); }\n`,
  "face.ts": `function used(): void { console.log("folosit"); }
function unused(): void { behindUnused(); }
function behindUnused(): void { console.log("mort"); }
export default { used, unused };
`,
  "generic.ts": `interface Journal<Kinds> { run<K extends keyof Kinds>(kind: K, payload: Kinds[K]): number; latest(): Kinds | null; lost(): Kinds | null }
function createJournal<Kinds>(): Journal<Kinds> {
  function run<K extends keyof Kinds>(kind: K, payload: Kinds[K]): number { return kind === payload ? 1 : 0; }
  return { run, latest() { return null; }, lost() { return null; } };
}
export function runGeneric(): number { const journal = createJournal<{ a: number }>(); return journal.latest()?.a ?? journal.run("a", 1); }
`,
  "indexed.ts": `export function createIndexed() {
  return { byText(): number { return 1; }, first(): number { return 1; }, second(): number { return 2; }, ignored(): number { return 0; } };
}
`,
  "domains.ts": `interface Domains { a: { x: number }; b: { y: number } }
interface Described<D extends keyof Domains> { domain: D; build(context: Domains[D]): number }
type AnyDescribed = { [D in keyof Domains]: Described<D> }[keyof Domains];
export function describe<D extends keyof Domains>(domain: D, count: (context: Domains[D]) => number): Described<D> {
  return { domain, build: (context: Domains[D]) => count(context) };
}
export function buildAll(items: readonly AnyDescribed[], context: Domains["a"] & Domains["b"]): number[] { return items.map(item => item.build(context)); }
`,
  "alerts.ts": `interface SenderDeps { send(text: string): void; clock(): number }
interface AlertDeps extends SenderDeps { logger(text: string): void; retry(): number; journal: number }
function deliver(deps: SenderDeps): void { deps.send(String(deps.clock())); }
function again({ attempt }: { attempt(): number }): number { return attempt(); }
export function startAlerts(deps: AlertDeps): void { deps.logger("pornit"); deliver(deps); again({ attempt: deps.retry }); }
`,
  "forwarding.ts": `interface FactoryDeps { read(): number; lost: number }
interface OuterDeps { read(): number; lost: number; kept: number }
function build(deps: FactoryDeps): number { return deps.read(); }
export function outer(deps: OuterDeps): number { return build({ ...deps, lost: 2 }) + build(deps) + deps.kept; }
console.log(outer({ read: () => 1, lost: 1, kept: 1 }));
`,
  "startup.ts": `function setup(): number { console.log("pornit"); return 1; }
function later(): number { return 2; }
export const started = setup();
export const deferred = () => later();
`,
  "orphan.ts": `export const lost = 1;\n`,
  "test/store.test.ts": `import { createStore, testHook } from "../store.js";\nimport { deferred, started } from "../startup.js";\nconsole.log(started, deferred());\ntestHook();\ncreateStore().reset();\n`
};

function analyze(files: Record<string, string>): DeadCodeReport {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cod-mort-"));
  try {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    return analyzeDeadCode(root, {
      entries: ["main.ts"],
      isTest: file => file.startsWith("test/"),
      isTestEntry: file => file.endsWith(".test.ts")
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const report = analyze(PROJECT);
const names = (findings: ReadonlyArray<{ name: string }>): string[] => findings.map(finding => finding.name).sort();

test("un lant de functii care se cheama doar intre ele e mort in intregime", () => {
  for (const name of ["top", "middle", "deepest", "FORGOTTEN"]) {
    assert.ok(names(report.unreachable).includes(name), `${name} nu e atins de la nicio intrare`);
  }
});

test("codul folosit prin interfata, reexport, import dinamic sau metoda generica ramane viu", () => {
  const dead = [...names(report.unreachable), ...names(report.testOnly), ...names(report.unusedMembers), ...names(report.testOnlyMembers)];
  for (const name of ["createStore", "read", "shared", "loaded", "helper", "used", "run", "latest", "runGeneric", "LIMIT", "Total"]) {
    assert.equal(dead.includes(name), false, `${name} e folosit in productie`);
  }
});

test("ce apeleaza doar testele e raportat separat de ce nu apeleaza nimeni", () => {
  assert.deepEqual(names(report.testOnly), ["deferred", "later", "started", "testHook"]);
  assert.deepEqual(names(report.testOnlyMembers), ["reset"]);
  assert.deepEqual(names(report.unusedMembers), ["ignored", "lost", "never", "unused"]);
});

test("o metoda ceruta printr-un nume literal e folosita, la fel ca prin punct", () => {
  for (const name of ["byText", "first", "second"]) assert.equal(names(report.unusedMembers).includes(name), false, name);
});

test("ce ruleaza la incarcarea modulului e cod de productie, chiar daca rezultatul il citesc doar testele", () => {
  assert.equal(names(report.testOnly).includes("setup"), false, "initializatorul chiar cheama setup in productie");
  assert.ok(names(report.testOnly).includes("later"), "corpul unei functii amanate nu ruleaza la incarcare");
});

test("o functie pusa in fata modulului, dar necitita de nimeni, nu tine in viata ce cheama ea", () => {
  assert.ok(names(report.unreachable).includes("behindUnused"));
});

test("exportul de prisos, fisierul orfan si eroarea necitita sunt gasite", () => {
  assert.ok(names(report.needlessExports).includes("internalOnly"));
  assert.equal(names(report.needlessExports).includes("createStore"), false);
  assert.deepEqual(report.unloadedFiles, ["orphan.ts"]);
  assert.deepEqual(names(report.unusedCatchBindings), ["error"]);
});

test("o dependinta ceruta degeaba e gasita, iar una folosita sau data mai departe nu", () => {
  assert.deepEqual(names(report.unusedDependencies), ["AlertDeps.journal", "FactoryDeps.lost", "OuterDeps.lost"]);
});

test("o dovada de tip nu e cod mort, desi nu o foloseste nimeni", () => {
  assert.equal(names(report.unreachable).includes("PortHasRead"), false);
  assert.equal(names(report.needlessExports).includes("PortHasRead"), false);
});

const CLEAN: DeadCodeReport = {
  files: 1, declarations: 1, unreachable: [], testOnly: [], unusedMembers: [], testOnlyMembers: [],
  needlessExports: [], unloadedFiles: [], unusedCatchBindings: [], unusedDependencies: []
};
const hook = { file: "a.ts", line: 2, name: "reset" };

test("o portita de test trece doar declarata, iar declaratia ramasa fara rost pica", () => {
  const declared = parseTestApi(JSON.stringify({ "a.ts": { reset: "contor global" } }));
  assert.equal(deadCodeProblems({ ...CLEAN, testOnly: [hook] }, new Map()).length, 1);
  assert.deepEqual(deadCodeProblems({ ...CLEAN, testOnlyMembers: [hook] }, declared), []);
  assert.match(deadCodeProblems(CLEAN, declared).join("\n"), /a\.ts reset .*nu mai e folosit doar de teste/);
});

test("fiecare fel de cod mort face gate-ul sa pice", () => {
  for (const kind of ["unreachable", "unusedMembers", "needlessExports", "unusedCatchBindings", "unusedDependencies"] as const) {
    const report = { ...CLEAN };
    report[kind] = [hook];
    assert.equal(deadCodeProblems(report, new Map()).length, 1, kind);
  }
  assert.equal(deadCodeProblems({ ...CLEAN, unloadedFiles: ["b.ts"] }, new Map()).length, 1);
});

test("o portita fara motiv nu e acceptata", () => {
  assert.throws(() => parseTestApi(JSON.stringify({ "a.ts": { reset: " " } })), /lipseste motivul/);
});

test("un script care se numeste doar pe el insusi nu e considerat pornit de cineva", () => {
  assert.deepEqual(referencedScripts({
    "package.json": "node dist/scripts/check-a.js && node scripts/build.ts",
    "scripts/check-b.ts": "Rulare: node dist/scripts/check-b.js"
  }), ["scripts/build.ts", "scripts/check-a.ts"]);
});

test("un program din folderul de teste pornit din package.json este folosit, unul nepornit nu", () => {
  const packageText = JSON.stringify({ scripts: {
    "canary:commands:prebuilt": "node dist/test/commandSimulation/askLiveSources.js",
    "test:prebuilt": "node --test \"dist/test/**/*.test.js\""
  } });
  assert.deepEqual(testProgramsIn(packageText), ["test/commandSimulation/askLiveSources.ts"]);
});
