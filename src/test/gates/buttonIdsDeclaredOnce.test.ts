import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import * as buttonIds from "../../features/command-routing/buttonIds.js";
import { eachNode, loadModulesUnder, parseModule, type ModuleQuery } from "./sourceStructureQueries.js";
import { describeValue } from "../../shared/plainValues.js";

const OWN_FORMAT = new Set(["features/command-routing/buttonIds.ts", "features/personal-alerts/dealActionRow.ts"]);
const families = Object.values(buttonIds);

function isWrittenText(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isRegularExpressionLiteral(node);
}

function readsCustomId(node: ts.Node): boolean {
  return /\bcustomId\b/.test(node.getText());
}

function handwrittenIds(query: ModuleQuery): string[] {
  const found: string[] = [];
  eachNode(query, node => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === "custom_id" && isWrittenText(node.initializer)) found.push(node.getText());
    if (ts.isBinaryExpression(node) && [node.left, node.right].some(readsCustomId) && [node.left, node.right].some(side => isWrittenText(side) && side.getText().length > 2)) found.push(node.getText());
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const written = node.arguments.some(isWrittenText);
    if (written && (node.expression.name.text === "setCustomId" || readsCustomId(node.expression.expression))) found.push(node.getText());
    if (["exec", "test"].includes(node.expression.name.text) && node.arguments.some(readsCustomId)) found.push(node.getText());
  });
  return found;
}

test("id-urile butoanelor nu se scriu de mana in afara definitiei lor", () => {
  const handwritten = ["features", "app"]
    .flatMap(folder => loadModulesUnder([folder], relativePath => !OWN_FORMAT.has(relativePath)))
    .flatMap(query => handwrittenIds(query).map(text => `${query.relativePath}: ${text}`));
  assert.deepEqual(handwritten, [], "butonul se creeaza si se citeste prin aceeasi familie din buttonIds.ts");
});

test("verificarea vede crearea si citirea scrise de mana", () => {
  const cases = [
    "const row = { custom_id: `cerere:aproba:${id}` };",
    "button.setCustomId(\"cerere:aproba\");",
    "if (route.customId.startsWith(\"cerere:\")) run();",
    "const match = /^cerere:(.+)$/.exec(interaction.customId ?? \"\");",
    "const mine = BUTTON.test(route.customId);",
    "if (interaction.customId === `cerere:${id}`) run();"
  ];
  for (const source of cases) assert.equal(handwrittenIds(parseModule("proba.ts", source)).length > 0, true, source);
  assert.deepEqual(handwrittenIds(parseModule("proba.ts", "const row = { custom_id: BUTTONS.id(\"approve\", id) }; const read = BUTTONS.read(interaction.customId ?? \"\");")), []);
});

test("fiecare buton creat se citeste inapoi doar de familia lui", () => {
  assert.equal(new Set(families.map(family => family.prefix)).size, families.length);
  const created = [
    { family: buttonIds.AD_REQUEST_BUTTONS, ids: createdIds(buttonIds.AD_REQUEST_BUTTONS) },
    { family: buttonIds.PERMISSION_REQUEST_BUTTONS, ids: createdIds(buttonIds.PERMISSION_REQUEST_BUTTONS) },
    { family: buttonIds.APPEAL_BUTTONS, ids: createdIds(buttonIds.APPEAL_BUTTONS) }
  ];
  assert.equal(created.length, families.length, "o familie noua se adauga si aici");
  for (const { family, ids } of created) {
    for (const customId of ids) {
      const readers = families.filter(candidate => candidate.read(customId) !== null);
      assert.deepEqual(readers, [family], customId);
    }
  }
});

function createdIds<Action extends string>(family: buttonIds.ButtonFamily<Action>): string[] {
  return family.actions.map(action => {
    const customId = family.id(action, "caz-1:rest");
    assert.deepEqual(family.read(customId), { action, subject: "caz-1:rest" });
    return customId;
  });
}

test("un id necunoscut, gol sau prea lung este respins", () => {
  const { APPEAL_BUTTONS } = buttonIds;
  for (const customId of [undefined, "", "moderation-appeal", "moderation-appeal:open", "moderation-appeal:open:", "moderation-appeal:sterge:c1", "moderation-appeal-text:open:c1"]) {
    assert.equal(APPEAL_BUTTONS.read(customId), null, describeValue(customId));
  }
  assert.throws(() => APPEAL_BUTTONS.id("open", ""), RangeError);
  assert.throws(() => APPEAL_BUTTONS.id("open", "x".repeat(100)), RangeError);
});
