import test from "node:test";
import assert from "node:assert/strict";
import { PermissionsBitField, REST, Routes, SlashCommandBuilder } from "discord.js";
import ts from "typescript";

import { COMMAND_OPTIONS, type OptionKind, type PossibleOption, type RequiredOption } from "../../features/command-catalog/commandOptions.js";
import slashDefinitions from "../../features/command-definitions/slashCommandDefinitions.js";
import type { Proven } from "../../shared/dependencyKeyContract.js";
import { SUPPORTED_CURRENCIES } from "../../shared/domain.js";
import { recordsIn, textOf } from "../../shared/unknownValues.js";
import { eachNode, loadModulesUnder, parseModule, type ModuleQuery } from "./sourceStructureQueries.js";
import { requiredNumber } from "../requiredValues.js";
import { describeValue } from "../../shared/plainValues.js";

const KIND_BY_DISCORD_TYPE: Readonly<Record<number, OptionKind>> = {
  3: "string", 4: "integer", 5: "boolean", 6: "user", 7: "channel", 8: "role", 10: "number", 11: "attachment"
};
const SUBCOMMAND_TYPES = new Set([1, 2]);
const OPTION_READERS = /^get(?:String|Integer|Number|Boolean|User|Member|Channel|Role|Mentionable|Attachment)$/;
const ONLY_READER = "features/command-routing/receivedOptions.ts";

function optionsByPath(path: string, node: Record<string, unknown>): [string, Record<string, string>][] {
  const options = recordsIn(node.options);
  const inner = options.filter(option => SUBCOMMAND_TYPES.has(requiredNumber(option.type)));
  if (inner.length > 0) return inner.flatMap(option => optionsByPath(`${path} ${textOf(option.name)}`, option));
  if (options.length === 0) return [];
  return [[path, Object.fromEntries(options.map(option =>
    [textOf(option.name), `${describeValue(KIND_BY_DISCORD_TYPE[requiredNumber(option.type)])}${option.required === true ? "" : "?"}`]))]];
}

function directReads(query: ModuleQuery): string[] {
  const found: string[] = [];
  eachNode(query, node => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && OPTION_READERS.test(node.expression.name.text)
      && /options\b\)?$/.test(node.expression.expression.getText())) found.push(`${query.relativePath}: ${node.getText()}`);
  });
  return found;
}

test("un nume gresit sau o optiune facultativa ceruta ca obligatorie nu trece de compilare", () => {
  const checked: [
    Proven<"joc" extends RequiredOption<"add price-alert", "string"> ? true : false>,
    Proven<"jocul" extends PossibleOption<"add price-alert", "string"> ? false : true>,
    Proven<"price" extends PossibleOption<"add price-alert", "string"> ? false : true>,
    Proven<"motiv" extends RequiredOption<"kick", "string"> ? false : true>,
    Proven<"durata" extends RequiredOption<"ban" | "mute add", "string"> ? false : true>,
    Proven<"durata" extends PossibleOption<"kick" | "mute add", "string"> ? true : false>
  ] = [true, true, true, true, true, true];
  assert.ok(checked.every(proof => proof));
});

test("optiunile declarate sunt exact cele trimise la Discord", () => {
  const { buildSlashCommandDefinitions } = slashDefinitions.createSlashCommandDefinitions({
    SlashCommandBuilder, PermissionsBitField, Routes, REST, SUPPORTED_CURRENCIES, logger: () => undefined, env: {}
  });
  const sent = Object.fromEntries(buildSlashCommandDefinitions().flatMap(command => optionsByPath(command.name, { ...command })));
  assert.deepEqual(sent, COMMAND_OPTIONS, "actualizeaza command-catalog/commandOptions.ts dupa definitia comenzii");
});

test("optiunile unei comenzi se citesc numai prin optionsOf", () => {
  const direct = [["features"], ["app"]].flatMap(folder => loadModulesUnder(folder)).filter(query => query.relativePath !== ONLY_READER).flatMap(directReads);
  assert.deepEqual(direct, [], "foloseste optionsOf(interaction, \"comanda\"): un nume gresit opreste compilarea");
});

test("verificarea prinde o citire directa", () => {
  assert.equal(directReads(parseModule("proba.ts", "interaction.options?.getString?.(\"joc\", true); options.getInteger(\"x\");")).length, 2);
  assert.deepEqual(directReads(parseModule("proba.ts", "optionsOf(interaction, \"dlc\").text(\"joc\"); modal.fields.getTextInputValue(\"x\");")), []);
});
