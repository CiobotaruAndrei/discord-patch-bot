import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { evaluateEvidence, lowerCeilings, measureCeilings, parseCeilings } from "../../scripts/check-type-evidence.js";
import { analyzeTypeEvidence } from "../../scripts/typeEvidenceAnalysis.js";

import type { TypeEvidence } from "../../scripts/typeEvidenceAnalysis.js";

const SHARED = "export interface Deal { id: string; price?: number }\nexport declare function load(): ReturnType<typeof JSON.parse>;\n";
const PRELUDE = "import { load, type Deal } from './shared.js';\n";

const CAUGHT: Record<string, { category: keyof Omit<TypeEvidence, "files" | "discovered">; code: string }> = {
  "json-parse": { category: "declarations", code: "export const deal = JSON.parse('{}');" },
  "catch-reason": { category: "declarations", code: "export const run = (p: Promise<void>) => p.catch(reason => { throw reason; });" },
  "any-argument": { category: "expressions", code: "declare function keep(deal: Deal): void;\nkeep(load());" },
  "any-return": { category: "expressions", code: "export function read(): Deal { return load(); }" },
  "any-async-return": { category: "expressions", code: "export async function read(): Promise<Deal> { return load(); }" },
  "any-member": { category: "expressions", code: "export const id: string = load().id;" },
  "map-without-types": { category: "expressions", code: "export function read(m: Map<string, ReturnType<typeof JSON.parse>>): Map<string, Deal> { return m; }" },
  "assertion-from-unknown": { category: "assertions", code: "export const read = (value: unknown) => value as Deal;" },
  "assertion-narrower": { category: "assertions", code: "export const read = (value: string) => value as 'a' | 'b';" },
  "angle-assertion": { category: "assertions", code: "export const read = (value: unknown) => <Deal>value;" },
  "predicate": { category: "predicates", code: "export function isDeal(value: unknown): value is Deal { return Boolean(value); }" },
  "index-loss": { category: "indexLosses", code: "export function read(row: Record<string, unknown>): { price?: number } { return row; }" },
  "non-null": { category: "nonNull", code: "export const read = (deal: Deal | null) => deal!.id;" },
  "reflect-set": { category: "writes", code: "export const write = (deal: Deal) => Reflect.set(deal, 'id', 1);" },
  "object-assign": { category: "writes", code: "export const write = (deal: Deal, patch: { id: number }) => Object.assign(deal, patch);" },
  "object-as-optional-shape": { category: "assertions", code: "export const read = (value: object) => value as { price?: number };" },
  "record-as-optional-shape": { category: "assertions", code: "export const read = (row: Record<string, unknown>) => row as { price?: number };" },
  "nested-index-loss": { category: "indexLosses", code: "export function read(row: Record<string, unknown> | null): { deal?: { price?: number } | null }[] { const rows = [{ deal: row }]; return rows; }" },
  "answered-index-loss": { category: "indexLosses", code: "export function open(load: () => Promise<Record<string, unknown>>): () => Promise<{ price?: number }> { return load; }" },
  "received-index-loss": { category: "indexLosses", code: "export function listen(show: (deal: { price?: number }) => void): (row: Record<string, unknown>) => void { return show; }" },
  "object-into-optional-shape": { category: "indexLosses", code: "export function read(value: object): { price?: number } { return value; }" },
  "assign-any-key": { category: "writes", code: "export const write = (deal: Deal, patch: Record<string, unknown>) => Object.assign(deal, patch);" },
  "assign-computed-key": { category: "writes", code: "export const write = (deal: Deal, key: string) => Object.assign(deal, { [key]: 1 });" },
  "spread-computed-key": { category: "writes", code: "export const write = (deal: Deal, key: 'id' | 'price'): Deal => ({ ...deal, [key]: 1 });" },
  "missing-text": { category: "hiddenText", code: "export const text = (deal: Deal) => String(deal.price);" },
  "missing-in-template": { category: "hiddenText", code: "export const text = (deal: Deal) => `pret ${deal.price}`;" },
  "missing-in-tagged-template": { category: "hiddenText", code: "declare function tr(parts: TemplateStringsArray, ...values: unknown[]): string;\nexport const text = (deal: Deal) => tr`pret ${deal.price}`;" },
  "missing-concatenated": { category: "hiddenText", code: "export const text = (deal: Deal) => 'pret ' + deal.price;" },
  "missing-number": { category: "hiddenText", code: "export const price = (deal: Deal) => Number(deal.price);" },
  "unknown-text": { category: "hiddenText", code: "export const text = (value: unknown) => String(value || '');" },
  "object-text": { category: "hiddenText", code: "export const text = (deal: Deal) => `${deal}`;" },
  "object-list-text": { category: "hiddenText", code: "export const text = (deals: Deal[]) => String(deals);" },
  "generic-text": { category: "hiddenText", code: "export const text = <T>(value: T) => String(value);" },
  "mapped-text": { category: "hiddenText", code: "export const texts = (values: unknown[]) => values.map(String);" },
  "promise-dropped": { category: "lostPromises", code: "declare function save(): Promise<void>;\nexport function run(): void { save(); }" },
  "promise-void": { category: "lostPromises", code: "declare function save(): Promise<void>;\nexport function run(): void { void save(); }" },
  "promise-optional": { category: "lostPromises", code: "export function run(stop: () => void | Promise<void>): void { stop(); }" },
  "promise-after-finally": { category: "lostPromises", code: "declare function save(): Promise<void>;\nexport function run(): void { save().catch(() => undefined).finally(() => undefined); }" },
  "async-callback": { category: "lostPromises", code: "declare function later(run: () => void): void;\nlater(async () => undefined);" },
  "async-method": { category: "lostPromises", code: "export const task: { run(): void } = { async run() {} };" },
  "async-listener": { category: "lostPromises", code: "declare const source: { on(name: string, run: () => unknown): void };\nsource.on('end', async () => undefined);" },
  "unknown-answer": { category: "lostPromises", code: "export function run(stop: () => unknown): void { stop(); }" },
  "lost-operation": { category: "lostOptions", code: "interface Received { id: string }\ninterface Answerable { id: string; reply?: () => void }\ndeclare function answer(target: Answerable): void;\nexport function run(received: Received): void { answer(received); }" },
  "lost-by-composed-type": { category: "lostOptions", code: "interface Answerable { id: string; reply?: () => void }\ndeclare function answer(target: Answerable): void;\nexport function run(received: { id: string } & { name: string }): void { answer(received); }" },
  "lost-misspelled": { category: "lostOptions", code: "interface Saved { id: string; chanelId: string }\ninterface Wanted { id: string; channelId?: string }\nexport function read(saved: Saved): Wanted { return saved; }" },
  "unknown-optional-answer": { category: "lostPromises", code: "export function run(port: { stop?: () => unknown }): void { port.stop?.(); }" },
  "unknown-ids": { category: "unknownMatches", code: "export const own = (authorId: string | null, botId: string | null): boolean => authorId === botId;" },
  "shown-code": { category: "shownCodes", code: "declare function tr(parts: TemplateStringsArray, ...values: unknown[]): string;\nexport const text = (verdict: 'risky-file' | 'confirmed'): string => tr`Alerta ${verdict}`;" },
  "shown-code-list": { category: "shownCodes", code: "declare function tr(parts: TemplateStringsArray, ...values: unknown[]): string;\nexport const text = (stages: readonly ('cleanup' | 'recovery')[]): string => tr`Etape ${stages.join(', ')}`;" },
  "unknown-users": { category: "unknownMatches", code: "interface Person { id: string }\nexport const same = (asked: { user?: Person }, answered: { user?: Person }): boolean => asked.user?.id === answered.user?.id;" },
  "unknown-defaulted-id": { category: "unknownMatches", code: "export const other = (authorId: string | undefined, owner: string | null): boolean => (authorId ?? null) !== owner;" },
  "directive": { category: "directives", code: `// @ts-${"ignore"}\nexport const id: string = 1;` }
};

const ALLOWED: Record<string, string> = {
  "required-predicate": "export const keep = <T>(items: unknown[], accepts: (item: unknown) => item is T): T[] => items.filter(accepts);",
  "narrowing": "export const read = (value: unknown) => typeof value === 'string' ? value : '';",
  "unknown-annotation": "export const parsed: unknown = JSON.parse('{}');",
  "const-assertion": "export const KINDS = ['a', 'b'] as const;",
  "widening": "export const read = (deal: Deal) => deal as Deal | null;",
  "to-string": "export const text = String(1);",
  "defaulted-text": "export const text = (deal: Deal) => String(deal.price ?? 0);",
  "narrowed-template": "export const text = (deal: Deal) => deal.price === undefined ? '' : `pret ${deal.price}`;",
  "list-text": "export const text = (values: string[]) => String(values);",
  "own-text": "export const text = (link: { href: string; toString(): string }) => String(link);",
  "mapped-numbers": "export const texts = (values: number[]) => values.map(String);",
  "promise-caught": "declare function save(): Promise<void>;\nexport function run(): void { save().catch(() => undefined); }",
  "promise-both": "declare function save(): Promise<void>;\nexport function run(): void { save().then(() => undefined, () => undefined); }",
  "promise-awaited": "declare function save(): Promise<void>;\nexport async function run(): Promise<void> { await save(); }",
  "listener-caught": "declare function save(): Promise<void>;\ndeclare const source: { on(name: string, run: () => unknown): void };\nsource.on('end', () => save().catch(() => undefined));",
  "typed-map": "export const deals = new Map<string, Deal>();",
  "proven-assign": "export const write = (deal: Deal) => Object.assign(deal, { price: 3 });",
  "literal-computed-key": "export const write = (deal: Deal): Deal => ({ ...deal, ['price']: 1 });",
  "shown-command-name": "declare function tr(parts: TemplateStringsArray, ...values: unknown[]): string;\nexport const text = (type: 'bot-add' | 'webhook', label: string): string => tr`Cerere ${type} ${label}`;",
  "record-computed-key": "export const write = (key: string): Record<string, number> => ({ [key]: 1 });",
  "checked-key-write": "export function write(deal: Deal, key: 'price', value: number): void { deal[key] = value; }",
  "unknown-index": "export function read(row: Record<string, unknown>): { price?: unknown } { return row; }",
  "operation-known": "interface Received { id: string; reply: () => void }\ninterface Answerable { id: string; reply?: () => void }\ndeclare function answer(target: Answerable): void;\nexport function run(received: Received): void { answer(received); }",
  "optional-data-missing": "interface Saved { id: string }\ninterface Wanted { id: string; note?: string }\nexport function read(saved: Saved): Wanted { return saved; }",
  "known-id": "export const own = (authorId: string | null, botId: string): boolean => authorId === botId;",
  "same-state-id": "interface Place { parentId: string | null }\nexport const moved = (before: Place, after: Place): boolean => before.parentId !== after.parentId;",
  "missing-id-check": "export const known = (authorId: string | null): boolean => authorId !== null;",
  "unknown-async-return": "export async function read(): Promise<unknown> { return load(); }"
};

function analyzeSamples(): TypeEvidence {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "type-evidence-"));
  try {
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleDetection: "force", strict: true, types: [] },
      include: ["*.ts"]
    }));
    fs.writeFileSync(path.join(root, "shared.ts"), SHARED);
    for (const [name, { code }] of Object.entries(CAUGHT)) fs.writeFileSync(path.join(root, `caught-${name}.ts`), PRELUDE + code);
    for (const [name, code] of Object.entries(ALLOWED)) fs.writeFileSync(path.join(root, `allowed-${name}.ts`), PRELUDE + code);
    return analyzeTypeEvidence(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const evidence = analyzeSamples();

for (const [name, { category }] of Object.entries(CAUGHT)) {
  test(`prinde ${name} la categoria ${category}`, () => {
    assert.ok(evidence[category].some(finding => finding.file === `caught-${name}.ts`), `${name} trebuie raportat`);
  });
}

for (const name of Object.keys(ALLOWED)) {
  test(`nu raporteaza forma dovedita ${name}`, () => {
    const { files, discovered, ...categories } = evidence;
    assert.ok(files > 0 && files === discovered);
    const reported = Object.values(categories).flat().filter(finding => finding.file === `allowed-${name}.ts`);
    assert.deepEqual(reported, []);
  });
}

function evidenceWith(assertions: readonly string[], declarations: readonly string[] = []): TypeEvidence {
  const finding = (file: string) => ({ file, line: 1, subject: "x", detail: "y" });
  return {
    files: 1, discovered: 1, declarations: declarations.map(finding), expressions: [], assertions: assertions.map(finding),
    predicates: [], indexLosses: [], nonNull: [], writes: [], hiddenText: [], lostPromises: [], lostOptions: [], unknownMatches: [], shownCodes: [], directives: []
  };
}

test("any ascuns pica mereu, indiferent de plafoane", () => {
  const found = evidenceWith([], ["a.ts"]);
  assert.equal(evaluateEvidence(found, measureCeilings(found)).length, 1);
});

test("plafonul pica si cand creste, si cand a ramas mai sus decat codul", () => {
  const ceilings = measureCeilings(evidenceWith(["a.ts", "a.ts"]));
  assert.deepEqual(evaluateEvidence(evidenceWith(["a.ts", "a.ts"]), ceilings), []);
  assert.ok(evaluateEvidence(evidenceWith(["a.ts", "a.ts", "a.ts"]), ceilings).some(line => line.includes("3, plafon 2")));
  assert.ok(evaluateEvidence(evidenceWith(["a.ts", "a.ts", "b.ts"]), ceilings).some(line => line.startsWith("b.ts")));
  assert.ok(evaluateEvidence(evidenceWith(["a.ts"]), ceilings).some(line => line.includes("types:baseline")));
});

test("regenerarea plafoanelor accepta mutarea intre fisiere, dar niciodata un total mai mare", () => {
  const previous = measureCeilings(evidenceWith(["a.ts", "a.ts"]));
  const moved = measureCeilings(evidenceWith(["b.ts", "b.ts"]));
  assert.deepEqual(lowerCeilings(moved, previous), moved);
  assert.throws(() => lowerCeilings(measureCeilings(evidenceWith(["a.ts", "b.ts", "c.ts"])), previous), /poate doar sa scada: 2 -> 3/);
});

test("fisierul de plafoane invalid e respins, nu citit ca zero", () => {
  assert.throws(() => parseCeilings("[]"), TypeError);
  assert.throws(() => parseCeilings(JSON.stringify({ assertions: { "a.ts": "2" } })), /Plafon invalid/);
});
