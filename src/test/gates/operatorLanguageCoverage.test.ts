import test from "node:test";
import assert from "node:assert/strict";

import logTexts from "../../shared/language/english/logs.json" with { type: "json" };
import scannerTexts from "../../shared/language/english/scanner.json" with { type: "json" };
import { ENGLISH_TEXTS } from "../../shared/language/english/index.js";
import { collectLoggedTexts, loggedModules } from "./logTexts.js";

const logged = collectLoggedTexts(loggedModules());
const placeholders = (text: string) => [...text.matchAll(/\{\d+\}/g)].map(match => match[0]).sort();

test("fiecare text scris in loguri are varianta in engleza", () => {
  assert.ok(logged.length > 500, "cititorul nu mai gaseste textele din loguri");
  const known = new Set([...Object.keys(logTexts), ...Object.keys(scannerTexts), ...Object.keys(ENGLISH_TEXTS)]);
  assert.deepEqual(logged.filter(({ text }) => !known.has(text)), [], "adauga traducerea in shared/language/english/logs.json");
});

test("catalogul logurilor nu pastreaza traduceri nefolosite si nu pierde valori", () => {
  const used = new Set(logged.map(({ text }) => text));
  assert.deepEqual(Object.keys(logTexts).filter(text => !used.has(text)), []);
  assert.deepEqual(Object.entries(logTexts).filter(([romanian, english]) => placeholders(romanian).join() !== placeholders(english).join()), []);
});
