import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { COMMAND_CATALOG_HELP } from "../../features/command-catalog/commandCatalog.js";
import { ENGLISH_TEXTS } from "../../shared/language/english/index.js";
import { eachNode, loadModulesUnder, parseModule, type ModuleQuery } from "./sourceStructureQueries.js";
import { itemAt } from "../itemAt.js";
import { describeValue } from "../../shared/plainValues.js";

const RAW_READERS: Readonly<Record<string, string>> = {
  "features/command-routing/commandMatch.ts": "singurul loc care citeste numele venit de la Discord si il verifica in catalog",
  "features/admin-access/adminAccessResolver.ts": "cauta regula de acces dupa numele primit; un nume necunoscut nu are regula",
  "features/admin-access/adminCommandAccessScope.ts": "construieste cheia regulii de rol din comanda primita",
  "features/command-snooze/commandSnoozeState.ts": "construieste cheia pauzei din comanda primita"
};
const OPTION_READERS = new Set(["getSubcommand", "getSubcommandGroup"]);
const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]);

function rawCommandReads(query: ModuleQuery): string[] {
  const found: string[] = [];
  eachNode(query, node => {
    if (ts.isPropertyAccessExpression(node) && OPTION_READERS.has(node.name.text) && ts.isCallExpression(node.parent) && node.parent.expression === node) {
      found.push(node.parent.getText());
    }
    if (ts.isBinaryExpression(node) && EQUALITY.has(node.operatorToken.kind) && ts.isStringLiteral(node.right)
      && ts.isPropertyAccessExpression(node.left) && node.left.name.text === "commandName") found.push(node.getText());
  });
  return found;
}

const PATHS = COMMAND_CATALOG_HELP.map(entry => entry.command.slice(1));
const NAMES = new Set(PATHS.map(path => path.split(" ")[0]));

const HTTP_PATHS = new Set(["metrics"]);

function isKnownMention(mention: string): boolean {
  const [name, ...rest] = mention.split(" ");
  if (!NAMES.has(name)) return false;
  const inner = PATHS.filter(path => path.startsWith(`${describeValue(name)} `));
  return inner.length === 0 || rest.length === 0
    || inner.some(path => path === mention || path.startsWith(`${mention} `) || mention.startsWith(`${path} `));
}

function unknownMentions(text: string): string[] {
  const quoted = [...text.matchAll(/`\/([a-z][a-z-]*(?: [a-z][a-z-]*)*)/g)].map(match => itemAt(match, 1));
  const inProse = [...text.matchAll(/(?:^|[\s("])\/([a-z][a-z-]*)/g)].map(match => itemAt(match, 1)).filter(name => !HTTP_PATHS.has(name));
  return [...quoted, ...inProse].filter(mention => !isKnownMention(mention));
}

test("numele comenzii primite se citeste numai prin functiile verificate in catalog", () => {
  const raw = loadModulesUnder(["features"])
    .filter(query => !(query.relativePath in RAW_READERS))
    .flatMap(query => rawCommandReads(query).map(text => `${query.relativePath}: ${text}`));
  assert.deepEqual(raw, [], "foloseste isCommand sau subcommandOf: un nume gresit opreste compilarea");
});

test("fiecare cititor direct mai este necesar", () => {
  for (const file of Object.keys(RAW_READERS)) {
    const query = loadModulesUnder(["features"]).find(module => module.relativePath === file);
    assert.ok(query && /getSubcommand|commandName/.test(query.source.text), `${file} nu mai citeste comanda direct`);
  }
});

test("textele pentru utilizatori trimit numai la comenzi care exista", () => {
  const wrong = Object.entries(ENGLISH_TEXTS).flatMap(([romanian, english]) =>
    [...unknownMentions(romanian), ...unknownMentions(english)].map(mention => `/${mention} in: ${romanian}`));
  assert.deepEqual(wrong, []);
});

test("verificarea prinde o citire directa si o comanda care nu exista", () => {
  assert.equal(rawCommandReads(parseModule("proba.ts", "if (interaction.commandName === \"set\") run(interaction.options.getSubcommand());")).length, 2);
  assert.deepEqual(rawCommandReads(parseModule("proba.ts", "if (isCommand(interaction, \"set mode\")) run();")), []);
  assert.deepEqual(unknownMentions("Foloseste `/remove-warn` sau `/warn delete`."), ["remove-warn", "warn delete"]);
  assert.deepEqual(unknownMentions("Foloseste /template reset sau (/tamplate reset)."), ["tamplate"]);
  assert.deepEqual(unknownMentions("Foloseste `/warn remove`, `/help` sau `/set stores reset`."), []);
});
