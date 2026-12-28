import * as ts from "typescript";
import { eachNode, loadModulesUnder, type ModuleQuery } from "./sourceStructureQueries.js";

const LOGGED_ROOTS = ["features", "app", "domain", "shared", "sources", "infra", "config"] as const;
const LOG_CALL = /(^|\.)(logger|log|report|recordAlertFailure)\??$/;
const LOGGED_PROPERTIES = new Set(["failureMessage", "baselineWarnMessage", "no-follow-up", "expired", "failed", "reason", "message", "error"]);
const STARTUP_MODULES = /^shared\/(env\w*|logging)\.ts$/;

export interface LoggedText {
  text: string;
  place: string;
}

export function loggedModules(): ModuleQuery[] {
  return LOGGED_ROOTS.flatMap(root => loadModulesUnder([root]));
}

function variantsOf(node: ts.Node): string[] | null {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node)) return variantsOf(node.expression);
  if (ts.isTemplateExpression(node)) return [node.templateSpans.reduce((text, span) => `${text}{}${span.literal.text}`, node.head.text)];
  if (ts.isConditionalExpression(node)) return [...variantsOf(node.whenTrue) ?? ["{}"], ...variantsOf(node.whenFalse) ?? ["{}"]];
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.PlusToken) return null;
  const endings = variantsOf(node.right) ?? ["{}"];
  return (variantsOf(node.left) ?? ["{}"]).flatMap(start => endings.map(end => `${start}${end}`));
}

function isPhrase(text: string): boolean {
  const words = text.replace(/\{\d+\}/g, " ");
  return /\p{L}{3,}/u.test(words) && /\S\s+\S/.test(text);
}

function numbered(text: string): string {
  let index = 0;
  return text.replace(/(?:\{\})+/g, () => `{${index++}}`);
}

function textNodesOf(node: ts.Node, startup: boolean): readonly ts.Node[] {
  if (startup && (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) && !ts.isImportDeclaration(node.parent) && !ts.isExpressionStatement(node.parent)) return [node];
  if (ts.isCallExpression(node) && LOG_CALL.test(node.expression.getText())) return node.arguments;
  if (ts.isNewExpression(node) && /Error$/.test(node.expression.getText())) return (node.arguments ?? []).slice(0, 1);
  if (ts.isPropertyAssignment(node) && LOGGED_PROPERTIES.has(node.name.getText().replace(/"/g, ""))) return [node.initializer];
  return [];
}

export function collectLoggedTexts(modules: readonly ModuleQuery[]): LoggedText[] {
  const found: LoggedText[] = [];
  for (const query of modules) {
    const startup = STARTUP_MODULES.test(query.relativePath.replace(/\\/g, "/"));
    eachNode(query, node => {
      for (const argument of textNodesOf(node, startup)) {
        const place = `${query.relativePath}:${query.source.getLineAndCharacterOfPosition(argument.getStart()).line + 1}`;
        found.push(...(variantsOf(argument) ?? []).map(numbered).filter(text => isPhrase(text)).map(text => ({ text, place })));
      }
    });
  }
  return found;
}
