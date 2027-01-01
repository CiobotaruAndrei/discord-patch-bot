import test from "node:test";
import assert from "node:assert/strict";

import { COMMAND_CATALOG_HELP } from "../../features/command-catalog/commandCatalog.js";
import { ENGLISH_TEXTS } from "../../shared/language/english/index.js";
import { realSlashCommandDefinitions } from "../slashDefinitionsTestKit.js";
import { recordOf, listOf } from "../../shared/unknownValues.js";
import { collectAdminAlertTexts, collectLanguageTexts, placeholdersOf, productionModules, untranslatedAlertTemplates, untranslatedInsertedWords, untranslatedShownTexts } from "./languageTexts.js";
import { parseModule } from "./sourceStructureQueries.js";
import { requiredText } from "../requiredValues.js";

const modules = productionModules();
const texts = collectLanguageTexts(modules);
const SEPARATELY_CHECKED = /^(?:features\/(?:command-(?:catalog|definitions)|threat-inspection\/(?:contentTypeDetection|nativeInspectorRouting|reputationEngine|archiveInspectionBudget|passiveArchiveInspection))|shared\/operationJournalExecution)/;
const ALERT_TEXTS = collectAdminAlertTexts(modules);
const HELP_TEXTS = COMMAND_CATALOG_HELP.flatMap(entry => [entry.description, ...(entry.notes ?? [])]);

function slashDescriptions(node: unknown): string[] {
  const { description, options } = recordOf(node);
  return [...(typeof description === "string" && description ? [description] : []), ...listOf(options).flatMap(slashDescriptions)];
}
const SLASH_TEXTS = realSlashCommandDefinitions().flatMap(slashDescriptions);

test("fiecare text aratat utilizatorilor are varianta in engleza", () => {
  assert.ok(texts.uses.length > 1500 && HELP_TEXTS.length > 150 && SLASH_TEXTS.length > 300, "cititorul de texte nu mai recunoaste sursele");
  const missing = [...texts.uses, ...ALERT_TEXTS, ...HELP_TEXTS.map(key => ({ key, place: "/help" })), ...SLASH_TEXTS.map(key => ({ key, place: "descriere comanda" }))]
    .filter(({ key }) => !Object.hasOwn(ENGLISH_TEXTS, key));
  assert.deepEqual(missing, [], "adauga traducerea in shared/language/english");
});

test("traducerile pastreaza toate valorile din textul romanesc si nu sunt goale", () => {
  const different = Object.entries(ENGLISH_TEXTS)
    .filter(([romanian, english]) => !english.trim() || placeholdersOf(romanian) !== placeholdersOf(english));
  assert.deepEqual(different, []);
});

test("listele de traduceri nu pastreaza texte care nu mai exista in cod", () => {
  const used = new Set([...[...texts.uses, ...ALERT_TEXTS].map(use => use.key), ...HELP_TEXTS, ...SLASH_TEXTS]);
  const choiceNames = new Set(realSlashCommandDefinitions().flatMap(function names(node: unknown): string[] {
    const { choices, options } = recordOf(node);
    return [...listOf(choices).map(choice => requiredText(recordOf(choice).name)), ...listOf(options).flatMap(names)];
  }));
  assert.deepEqual(Object.keys(ENGLISH_TEXTS).filter(key => !used.has(key) && !choiceNames.has(key)), []);
});

test("niciun text nu isi fixeaza limba la pornirea botului", () => {
  assert.deepEqual(texts.evaluatedAtLoad, [], "constantele de modul folosesc msg(...), nu tr`...`");
  assert.deepEqual(texts.computedDeferred, [], "msg primeste textul scris direct, altfel traducerea lui nu poate fi verificata");
});

test("textele puse direct in raspunsuri si embed-uri trec prin traducere", () => {
  assert.deepEqual(untranslatedShownTexts(modules.filter(module => !SEPARATELY_CHECKED.test(module.relativePath))), []);
});

test("un cuvant pus in interiorul unui text tradus este si el tradus", () => {
  assert.deepEqual(untranslatedInsertedWords(modules), []);
  const sample = parseModule("sample.ts", "const show = (name?: string) => tr`Surse: ${name ?? 'indisponibile'}, ${name ? 'ok' : tr\`fara\`}`;");
  assert.deepEqual(untranslatedInsertedWords([sample]), ["sample.ts:1  indisponibile"]);
});

test("alertele administrative au text traductibil, inclusiv explicatia si pasii de urmat", () => {
  assert.ok(ALERT_TEXTS.length > 80, "cititorul nu mai gaseste textele alertelor");
  assert.deepEqual(untranslatedAlertTemplates(modules), [], "un text compus trece prin tr`...` acolo unde este scris");
});

test("cititorul de texte prinde fiecare fel de abatere", () => {
  const sample = parseModule("sample.ts", [
    "const early = tr`Salut lume`;",
    "const late = msg(early);",
    "function show(name: string) { safeEdit(interaction, `Salut ${name} din nou lume`); return { title: 'Titlu fara traducere', text: 'Top active games', id: 'cod intern oarecare' }; }",
    "const REVERT_TITLE = 'Nu a putut fi anulata'; const other = { reason: 'Ruta nu este un obiect' };"
  ].join("\n"));
  const found = collectLanguageTexts([sample]);
  assert.deepEqual(found.uses, [{ key: "Salut lume", place: "sample.ts:1" }]);
  assert.deepEqual([found.evaluatedAtLoad, found.computedDeferred], [["sample.ts:1"], ["sample.ts:2"]]);
  assert.equal(untranslatedShownTexts([sample]).length, 4);
});
