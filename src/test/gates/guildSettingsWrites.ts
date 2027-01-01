import ts from "typescript";

import { eachNode, type ModuleQuery } from "./sourceStructureQueries.js";
import { itemAt } from "../itemAt.js";

const WRITE_METHODS = new Set(["updateOne", "updateMany", "findOneAndUpdate", "findByIdAndUpdate", "replaceOne", "findOneAndReplace", "bulkWrite", "insertMany", "create"]);
const READ_METHODS = new Set(["find", "findOne", "exists", "countDocuments"]);
const GUILD_MODEL = /^Guild(?:Moderation|Security|YoutubeState|FutureRelease)?Model$/;
const UPDATE_OPERATOR = /^\$[a-zA-Z]+$/;

export interface GuildSettingsWrites {
  readonly writesGuildModel: boolean;
  readonly writtenFields: readonly string[];
  readonly ownedNames: readonly string[];
  readonly unreadableUpdates: readonly string[];
}

function methodCall(node: ts.Node): { method: string; receiver: string; args: readonly ts.Expression[] } | null {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null;
  const receiver = node.expression.expression;
  const owner = ts.isPropertyAccessExpression(receiver) ? receiver.name.text : receiver.getText();
  return { method: node.expression.name.text, receiver: owner, args: [...node.arguments] };
}

function namedText(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)) return node.text;
  if (ts.isIdentifier(node) && (ts.isPropertyAssignment(node.parent) || ts.isShorthandPropertyAssignment(node.parent) || ts.isPropertySignature(node.parent))) {
    return node.parent.name === node ? node.text : null;
  }
  return null;
}

function fieldsIn(root: ts.Node, fields: ReadonlySet<string>, skipped: ReadonlySet<ts.Node>): Set<string> {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (skipped.has(node)) return;
    const name = namedText(node)?.replace(/^\$/, "").split(".")[0];
    if (name !== undefined && fields.has(name)) found.add(name);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

function updateSources(update: ts.Expression): ts.Expression[] {
  const sources: ts.Expression[] = [];
  const take = (expression: ts.Expression): void => {
    if (ts.isParenthesizedExpression(expression)) take(expression.expression);
    else if (ts.isConditionalExpression(expression)) { take(expression.whenTrue); take(expression.whenFalse); }
    else if (ts.isArrayLiteralExpression(expression)) expression.elements.forEach(take);
    else if (ts.isObjectLiteralExpression(expression)) {
      for (const property of expression.properties) {
        if (ts.isSpreadAssignment(property)) take(property.expression);
        else if (ts.isPropertyAssignment(property) && UPDATE_OPERATOR.test(property.name.getText())) take(property.initializer);
      }
    } else sources.push(expression);
  };
  take(update);
  return sources;
}

function rootIdentifier(expression: ts.Expression): ts.Identifier | null {
  if (ts.isIdentifier(expression)) return expression;
  if (ts.isCallExpression(expression) || ts.isPropertyAccessExpression(expression)) return rootIdentifier(expression.expression);
  return null;
}

function parameterNamed(node: ts.Node, name: string): ts.ParameterDeclaration | null {
  for (let current: ts.Node | undefined = node; current; current = current.parent) {
    if (!ts.isFunctionLike(current)) continue;
    const found = current.parameters.find(parameter => ts.isIdentifier(parameter.name) && parameter.name.text === name);
    if (found) return found;
  }
  return null;
}

function namesDeclaredBy(query: ModuleQuery): { imported: Set<string>; localTypes: Set<string> } {
  const imported = new Set<string>();
  const localTypes = new Set<string>();
  eachNode(query, node => {
    if (ts.isImportSpecifier(node) || ts.isNamespaceImport(node)) imported.add(node.name.text);
    if (ts.isImportClause(node) && node.name) imported.add(node.name.text);
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) localTypes.add(node.name.text);
  });
  return { imported, localTypes };
}

const CHECKED_FIELD_HELPERS: ReadonlyMap<string, number> = new Map([["guildField", 1], ["guildEntry", 1], ["guildPath", 1], ["guildPaths", 1], ["unsetGuildFields", Infinity]]);

function unreadable(source: ts.Expression, declared: ReturnType<typeof namesDeclaredBy>): boolean {
  const root = rootIdentifier(source);
  if (!root) return false;
  const namedFields = ts.isCallExpression(source) ? CHECKED_FIELD_HELPERS.get(root.text) : undefined;
  if (ts.isCallExpression(source) && namedFields !== undefined) return source.arguments.slice(0, namedFields).some(field => unreadable(field, declared));
  const parameter = parameterNamed(source, root.text);
  if (!parameter) return declared.imported.has(root.text);
  const type = parameter.type;
  if (type && ts.isTypeLiteralNode(type)) return false;
  return !type || !ts.isTypeReferenceNode(type) || !declared.localTypes.has(type.typeName.getText());
}

export function guildSettingsWrites(query: ModuleQuery, fields: ReadonlySet<string>): GuildSettingsWrites {
  const declared = namesDeclaredBy(query);
  const filters = new Set<ts.Node>();
  const written = new Set<string>();
  const unreadableUpdates: string[] = [];
  let writesGuildModel = false;
  eachNode(query, node => {
    const call = methodCall(node);
    if (!call || call.args.length === 0) return;
    if (READ_METHODS.has(call.method)) call.args.forEach(argument => filters.add(argument));
    if (!WRITE_METHODS.has(call.method)) return;
    const guildModel = GUILD_MODEL.test(call.receiver);
    if (!guildModel && call.receiver.endsWith("Model")) return;
    writesGuildModel ||= guildModel;
    const updates = call.args.length > 1 ? call.args.slice(1, 2) : call.args.slice(0, 1);
    if (call.args.length > 1) filters.add(itemAt(call.args, 0));
    for (const update of updates) {
      fieldsIn(update, fields, new Set()).forEach(field => written.add(field));
      if (guildModel) unreadableUpdates.push(...updateSources(update).filter(source => unreadable(source, declared)).map(source => source.getText()));
    }
  });
  return {
    writesGuildModel,
    writtenFields: [...written].sort(),
    ownedNames: [...fieldsIn(query.source, fields, filters)].sort(),
    unreadableUpdates
  };
}
