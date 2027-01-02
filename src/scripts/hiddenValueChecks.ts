import { SignatureKind, TypeFlags, type Checker, type Type } from "@typescript/native/sync";
import { SyntaxKind, type CallExpression, type Expression, type Node } from "@typescript/native/ast";
import {
  isArrowFunction,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isExpressionStatement,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isTemplateSpan,
  isVoidExpression
} from "@typescript/native/ast/is";

const CONVERTERS: ReadonlySet<string> = new Set(["String", "Number", "BigInt", "parseFloat", "parseInt"]);
const TEST_RUNNER = /@types\/node\/test/;
const LISTENERS: ReadonlySet<string> = new Set(["on", "once", "addListener"]);
const LISTS = /^(Readonly)?Array$/;
const PLAIN = TypeFlags.StringLike | TypeFlags.NumberLike | TypeFlags.BigIntLike | TypeFlags.BooleanLike | TypeFlags.Never;
const MISSING = TypeFlags.Undefined | TypeFlags.Null | TypeFlags.Void;
const SHAPELESS = TypeFlags.Unknown | TypeFlags.Any | TypeFlags.NonPrimitive;

export interface HiddenValues {
  text: (node: Node) => string | null;
  promise: (node: Node) => string | null;
}

function withoutParentheses(node: Expression): Expression {
  return isParenthesizedExpression(node) ? withoutParentheses(node.expression) : node;
}

function isText(type: Type | undefined): boolean {
  return Boolean(type && (type.flags & TypeFlags.StringLike) !== 0);
}

export function callbackIn(node: Node): Node | undefined {
  const parent = node.parent;
  if (!parent) return undefined;
  if (isMethodDeclaration(node)) return isObjectLiteralExpression(parent) ? node.name : undefined;
  if (!(isArrowFunction(node) || isFunctionExpression(node) || isIdentifier(node) || isPropertyAccessExpression(node))) return undefined;
  const isGiven = (isCallExpression(parent) && parent.arguments.some(argument => argument === node))
    || (isPropertyAssignment(parent) && parent.initializer === node)
    || isShorthandPropertyAssignment(parent);
  return isGiven ? node : undefined;
}

export function convertedValues(node: Node): readonly Expression[] {
  if (isTemplateSpan(node)) return [node.expression];
  if (isCallExpression(node) && isIdentifier(node.expression) && CONVERTERS.has(node.expression.text)) return node.arguments.slice(0, 1);
  return isBinaryExpression(node) && (node.operatorToken.kind === SyntaxKind.PlusToken || node.operatorToken.kind === SyntaxKind.PlusEqualsToken)
    ? [node.left, node.right]
    : [];
}

function rememberedByType<Result>(read: (type: Type) => Result): (type: Type) => Result {
  const known = new Map<Type, { result: Result }>();
  return type => {
    const found = known.get(type) ?? { result: read(type) };
    known.set(type, found);
    return found.result;
  };
}

export function createHiddenValueReader(checker: Checker, typeOf: (node: Node) => Type | undefined): HiddenValues {
  const hides = (type: Type, depth = 0): string | null => {
    if (type.isUnionType()) {
      for (const part of type.getTypes()) {
        const hidden = hides(part, depth);
        if (hidden) return hidden;
      }
      return null;
    }
    if ((type.flags & MISSING) !== 0) return "poate lipsi";
    if ((type.flags & PLAIN) !== 0) return null;
    if ((type.flags & SHAPELESS) !== 0) return "are forma necunoscuta";
    if ((type.flags & TypeFlags.TypeParameter) !== 0) {
      const limit = checker.getBaseConstraintOfType(type);
      return limit && limit !== type ? hides(limit, depth) : "are forma necunoscuta";
    }
    if (LISTS.test(type.getSymbol()?.name ?? "") && type.isTypeReference()) {
      const [item] = checker.getTypeArguments(type);
      return item && depth < 3 ? hides(item, depth + 1) : null;
    }
    const conversions = ["toString", "toLocaleString", "valueOf"].some(name => checker.getPropertyOfType(type, name)?.declarations.some(handle => {
      const owner = handle.path;
      return !/\/lib\.es5\.d\.ts$/.test(owner);
    }));
    return conversions || /^(Date|RegExp|Error)$/.test(type.getSymbol()?.name ?? "") ? null : "este obiect";
  };

  const hiddenIn = rememberedByType(type => hides(type));
  const isPromiseType = rememberedByType((type): boolean => type.isUnionType()
    ? type.getTypes().some(isPromise)
    : (type.flags & TypeFlags.Object) !== 0 && checker.getPropertyOfType(type, "then") !== undefined);
  function isPromise(type: Type | undefined): boolean {
    return type !== undefined && isPromiseType(type);
  }
  const returnsPromiseType = rememberedByType(type => (type.flags & TypeFlags.Object) !== 0 && checker.getSignaturesOfType(type, SignatureKind.Call).some(signature => isPromise(checker.getReturnTypeOfSignature(signature))));
  const returnsPromise = (type: Type | undefined): boolean => type !== undefined && returnsPromiseType(type);
  const ignoresAnswer = (type: Type | undefined): boolean => {
    if (!type) return false;
    const callable = (type.isUnionType() ? type.getTypes() : [type]).flatMap(part => checker.getSignaturesOfType(part, SignatureKind.Call));
    return callable.length > 0 && callable.every(signature => ((checker.getReturnTypeOfSignature(signature)?.flags ?? 0) & TypeFlags.Void) !== 0);
  };
  const isHandled = (call: CallExpression): boolean => {
    if (!isPropertyAccessExpression(call.expression)) return false;
    const method = call.expression.name.text;
    return (method === "catch" && call.arguments.length === 1) || (method === "then" && call.arguments.length === 2);
  };
  const isTestRegistration = (call: CallExpression): boolean =>
    TEST_RUNNER.test(checker.getResolvedSignature(call)?.declaration?.path ?? "");
  const isShapelessType = rememberedByType(type => (type.isUnionType() ? type.getTypes() : [type]).some(part => (part.flags & (TypeFlags.Unknown | TypeFlags.Any)) !== 0));
  const hasUnknownAnswer = (node: Expression): boolean => {
    const value = withoutParentheses(node);
    const type = isCallExpression(value) ? typeOf(value) : undefined;
    return type !== undefined && isShapelessType(type);
  };
  const isIgnored = (node: Expression): boolean => {
    const value = withoutParentheses(node);
    if (isBinaryExpression(value) && value.operatorToken.kind !== SyntaxKind.AmpersandAmpersandToken
      && value.operatorToken.kind !== SyntaxKind.BarBarToken && value.operatorToken.kind !== SyntaxKind.QuestionQuestionToken) return false;
    if (isVoidExpression(value)) return false;
    if (!isPromise(typeOf(value))) return false;
    return !(isCallExpression(value) && (isHandled(value) || isTestRegistration(value)));
  };

  const isListener = (node: Node): boolean => {
    const call = node.parent;
    return Boolean(call && isCallExpression(call) && call.arguments.some(argument => argument === node)
      && isPropertyAccessExpression(call.expression) && LISTENERS.has(call.expression.name.text));
  };
  const answersHandled = (node: Node): boolean => {
    if (!isArrowFunction(node) || isBlock(node.body)) return false;
    const answer = withoutParentheses(node.body);
    return isCallExpression(answer) && isHandled(answer);
  };
  const expectedCallback = (node: Node): Type | undefined => {
    const parent = node.parent;
    const callback = callbackIn(node);
    if (!parent || !callback || !returnsPromise(typeOf(callback))) return undefined;
    if (isMethodDeclaration(node) && isObjectLiteralExpression(parent) && isIdentifier(node.name)) {
      const owner = checker.getContextualType(parent);
      const slot = owner && checker.getPropertyOfType(owner, node.name.text);
      return slot && checker.getTypeOfSymbolAtLocation(slot, parent);
    }
    if (isShorthandPropertyAssignment(parent) && isIdentifier(node)) return checker.getContextualType(node);
    return isMethodDeclaration(node) || !(isArrowFunction(node) || isFunctionExpression(node) || isIdentifier(node) || isPropertyAccessExpression(node))
      ? undefined
      : checker.getContextualType(node);
  };

  const mapped = (node: Node): string | null => {
    const call = node.parent;
    if (!isIdentifier(node) || !CONVERTERS.has(node.text) || !call || !isCallExpression(call) || !call.arguments.some(argument => argument === node)) return null;
    const expected = checker.getContextualType(node);
    const [item] = expected ? checker.getSignaturesOfType(expected, SignatureKind.Call)[0]?.getParameters() ?? [] : [];
    const type = item && checker.getTypeOfSymbolAtLocation(item, node);
    const hidden = type ? hiddenIn(type) : null;
    return type && hidden ? `${checker.typeToString(type)} ${hidden}` : null;
  };

  return {
    text(node) {
      const given = mapped(node);
      if (given) return given;
      const values = convertedValues(node);
      if (values.length === 0) return null;
      if (isBinaryExpression(node) && !values.some(value => isText(typeOf(value)))) return null;
      for (const value of values) {
        const type = typeOf(value);
        const hidden = type ? hiddenIn(type) : null;
        if (type && hidden) return `${checker.typeToString(type)} ${hidden}`;
      }
      return null;
    },
    promise(node) {
      if ((isExpressionStatement(node) || isVoidExpression(node)) && isIgnored(node.expression)) return "eroarea nu este prinsa";
      if ((isExpressionStatement(node) || isVoidExpression(node)) && hasUnknownAnswer(node.expression)) return "raspunsul necunoscut poate fi o promisiune";
      const expected = expectedCallback(node);
      return expected && !answersHandled(node) && (isListener(node) || ignoresAnswer(expected)) ? "functie async data unde raspunsul este ignorat" : null;
    }
  };
}
