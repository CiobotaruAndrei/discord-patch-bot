import * as ts from "typescript";
import { eachNode, loadModulesUnder, type ModuleQuery } from "./sourceStructureQueries.js";

const TEXT_ROOTS = ["features", "app", "domain", "shared", "sources", "infra"] as const;
const SHOWN_PROPERTIES = new Set(["content", "title", "description", "placeholder", "label", "text"]);
const SHOWING_CALLS = new Set(["safeEdit", "safeReply", "safeFollowUp", "publish", "alertOwner"]);

export interface TextUse {
  key: string;
  place: string;
}

export interface LanguageTexts {
  uses: TextUse[];
  evaluatedAtLoad: string[];
  computedDeferred: string[];
}

export function productionModules(): ModuleQuery[] {
  return TEXT_ROOTS.flatMap(root => loadModulesUnder([root]));
}

function placeOf(query: ModuleQuery, node: ts.Node): string {
  return `${query.relativePath}:${query.source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
}

function templateKeyOf(template: ts.TemplateLiteral): string {
  if (ts.isNoSubstitutionTemplateLiteral(template)) return template.text;
  return template.templateSpans.reduce((text, span, index) => `${text}{${index}}${span.literal.text}`, template.head.text);
}

function isTag(node: ts.Node): node is ts.TaggedTemplateExpression {
  return ts.isTaggedTemplateExpression(node) && node.tag.getText() === "tr";
}

function insideFunction(node: ts.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) if (ts.isFunctionLike(parent)) return true;
  return false;
}

export function collectLanguageTexts(modules: readonly ModuleQuery[]): LanguageTexts {
  const found: LanguageTexts = { uses: [], evaluatedAtLoad: [], computedDeferred: [] };
  for (const query of modules) {
    eachNode(query, node => {
      if (isTag(node)) {
        found.uses.push({ key: templateKeyOf(node.template), place: placeOf(query, node) });
        if (!insideFunction(node)) found.evaluatedAtLoad.push(placeOf(query, node));
      }
      if (!ts.isCallExpression(node) || node.expression.getText() !== "msg") return;
      const [text] = node.arguments;
      if (ts.isStringLiteralLike(text)) found.uses.push({ key: text.text, place: placeOf(query, node) });
      else found.computedDeferred.push(placeOf(query, node));
    });
  }
  return found;
}

export function placeholdersOf(text: string): string {
  return [...new Set(text.match(/\{\d+\}/g) ?? [])].sort().join(" ");
}

const ROMANIAN_WORDS = /(?:^|[^\p{L}])(?:a|ai|al|ale|am|au|ca|canal\p{L}*|care|ce|cel|cu|de|din|dupa|este|eroare|fara|fi|fost|in|intr|la|mai|motiv\p{L}*|necunoscut\p{L}*|nu|ori|pana|pe|pentru|poate|prin|sa|sau|serverul\p{L}*|setat\p{L}*|si|simplu|sunt|un|una|unui)(?=[^\p{L}]|$)/iu;

export function romanianTextOf(node: ts.Node): string | null {
  if (!ts.isStringLiteral(node) && !ts.isTemplateLiteral(node)) return null;
  const text = ts.isStringLiteral(node) ? node.text : templateKeyOf(node);
  const prose = text.replace(/\{\d+\}/g, " ").replace(/`[^`]*`/g, " ");
  return /\p{L}{2,} \p{L}{2,}/u.test(prose) && ROMANIAN_WORDS.test(prose) ? text : null;
}

function isShown(node: ts.Node): boolean {
  let value = node;
  while (ts.isConditionalExpression(value.parent) || ts.isBinaryExpression(value.parent) || ts.isParenthesizedExpression(value.parent)) value = value.parent;
  const { parent } = value;
  if (ts.isPropertyAssignment(parent)) return parent.initializer === value && SHOWN_PROPERTIES.has(parent.name.getText());
  if (!ts.isCallExpression(parent)) return false;
  const callee = parent.expression.getText().split(".").at(-1) ?? "";
  return SHOWING_CALLS.has(callee) && parent.arguments.some(argument => argument === value);
}

export function untranslatedShownTexts(modules: readonly ModuleQuery[]): string[] {
  const found: string[] = [];
  for (const query of modules) {
    eachNode(query, node => {
      if (romanianTextOf(node) === null || ts.isTaggedTemplateExpression(node.parent) || !isShown(node)) return;
      found.push(`${placeOf(query, node)}  ${node.getText().slice(0, 90)}`);
    });
  }
  return found;
}
