import { TypeFlags, type Checker, type Type } from "@typescript/native/sync";
import type { Expression, Node } from "@typescript/native/ast";
import { isCallExpression, isIdentifier, isPropertyAccessExpression, isStringLiteral, isTaggedTemplateExpression, isTemplateExpression, isTemplateSpan } from "@typescript/native/ast/is";

const INTERNAL_CODE = /^[a-z][a-z0-9]*([-_:][a-z0-9]+)*$/;
const TYPED_BY_USERS: ReadonlySet<string> = new Set([
  "bot-add", "permission-grant", "moderation-mass", "webhook", "server-structure", "protected-resource-change",
  "new-account-alerts", "threat-protection", "moderation-guard", "anti-raid", "anti-raid-dry-run", "ad-protection",
  "channel", "category", "role",
  "shorts", "lives", "premieres",
  "compact", "detailed"
]);
const KNOWN_TO_MODERATORS: ReadonlySet<string> = new Set(["ban", "mute", "timeout"]);

function shownValue(node: Node): { value: Expression; isList: boolean } | null {
  if (!isTemplateSpan(node) || !node.parent || !isTemplateExpression(node.parent)) return null;
  const message = node.parent.parent;
  if (!message || !isTaggedTemplateExpression(message) || !isIdentifier(message.tag) || message.tag.text !== "tr") return null;
  const value = node.expression;
  return isCallExpression(value) && isPropertyAccessExpression(value.expression) && value.expression.name.text === "join"
    ? { value: value.expression.expression, isList: true }
    : { value, isList: false };
}

export function createShownCodeReader(checker: Checker, typeOf: (node: Node) => Type | undefined): (node: Node) => string | null {
  const itemOf = (type: Type): Type | undefined => type.isTypeReference() ? checker.getTypeArguments(type)[0] : undefined;
  return node => {
    const shown = shownValue(node);
    const type = shown && !isStringLiteral(shown.value) ? typeOf(shown.value) : undefined;
    const read = type && shown?.isList ? itemOf(type) : type;
    if (!read) return null;
    const codes = (read.isUnionType() ? read.getTypes() : [read])
      .filter(part => (part.flags & TypeFlags.StringLiteral) !== 0)
      .map(part => checker.typeToString(part).replaceAll("\"", ""))
      .filter(text => INTERNAL_CODE.test(text) && !TYPED_BY_USERS.has(text) && !KNOWN_TO_MODERATORS.has(text));
    return codes.length > 0 ? `${codes.slice(0, 4).join(", ")}: arata eticheta tradusa, nu codul intern` : null;
  };
}
