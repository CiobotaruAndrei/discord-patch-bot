import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as ts from "typescript";

import { inLanguage } from "../../shared/language/botLanguage.js";
import { scannerText } from "../../shared/language/scannerText.js";
import { romanianTextOf } from "./languageTexts.js";
import { eachNode, loadModulesUnder } from "./sourceStructureQueries.js";
import { itemAt } from "../itemAt.js";

const NATIVE_ROOT = path.join(process.cwd(), "native", "core", "src");
const OPERATOR_ONLY = /(isolatedInspection|nativeInspectorProcess|nativeInspectorRouting|untrustedContentInspection|reputationEngine|threatEngineMonitor|yaraRuleset|userTextPolicy|repeatedNotices)\.ts$/;
const OPERATOR_ONLY_NATIVE = new Set(["steam.rs", "yara_rules.rs"]);
const FRAGMENTS_AND_SIGNATURES = new Set([
  "This program cannot be run in DOS mode", "SQLite format 3\\0", "obiect {} 0 R", "impachetat cu",
  "foarte apropiat de", "inrudit cu", "care contine un link",
  "continut {cat_de_aproape} mostra {eticheta} cunoscuta {} din corpusul etichetat (categoria {}, distanta {distance})"
]);

function staysRomanian(text: string): boolean {
  const filled = text.replace(/\{\w*(:[^}]*)?\}/g, "7");
  return inLanguage("en", () => scannerText(filled)) === filled;
}

function nativeTexts(): { place: string; text: string }[] {
  return fs.readdirSync(NATIVE_ROOT)
    .filter(file => file.endsWith(".rs") && !OPERATOR_ONLY_NATIVE.has(file))
    .flatMap(file => {
      const production = itemAt(fs.readFileSync(path.join(NATIVE_ROOT, file), "utf8").split(/#\[cfg\((?:test|all\(test)/), 0);
      return [...production.matchAll(/"((?:[^"\\\n]|\\[\s\S])*)"/g)]
        .map(match => ({ place: file, text: itemAt(match, 1).replace(/\\\r?\n\s*/g, "") }))
        .filter(({ text }) => /[a-z]{3,} [a-z{(]/.test(text));
    });
}

function isCommandText(node: ts.Node): boolean {
  const { parent } = node;
  return ts.isTaggedTemplateExpression(parent) || (ts.isCallExpression(parent) && parent.expression.getText() === "msg");
}

function scannerTexts(): { place: string; text: string }[] {
  const found: { place: string; text: string }[] = [];
  for (const query of loadModulesUnder(["features", "threat-inspection"], file => !OPERATOR_ONLY.test(file))) {
    eachNode(query, node => {
      const text = romanianTextOf(node);
      if (text !== null && !isCommandText(node)) found.push({ place: query.relativePath, text });
    });
  }
  return found;
}

test("motivele gasite de scaner, din Rust si din TypeScript, au varianta in engleza", () => {
  const texts = [...nativeTexts(), ...scannerTexts()];
  assert.ok(texts.length > 150, "cititorul nu mai gaseste textele scanerului");
  assert.deepEqual(
    texts.filter(({ text }) => !FRAGMENTS_AND_SIGNATURES.has(text) && staysRomanian(text)),
    [],
    "adauga traducerea in shared/language/english/scanner.json"
  );
});

test("un motiv compus se traduce pana la capat, iar unul necunoscut ramane cum este", () => {
  const packed = "sectiunea .text are entropie mare (7.9), tipic pentru continut impachetat sau criptat";
  assert.equal(inLanguage("en", () => scannerText(packed)), "section .text has high entropy (7.9), typical of packed or encrypted content");
  assert.equal(scannerText(packed), packed);
  assert.equal(inLanguage("en", () => scannerText("regula operatorului: Fisier_Suspect")), "regula operatorului: Fisier_Suspect");
});
