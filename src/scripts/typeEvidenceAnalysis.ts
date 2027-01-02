import path from "node:path";
import {
  API,
  SignatureKind,
  SymbolFlags,
  TypeFlags,
  type Checker,
  type Project,
  type Type
} from "@typescript/native/sync";
import {
  SyntaxKind,
  type CallExpression,
  type Expression,
  type FunctionLikeDeclaration,
  type Identifier,
  type NewExpression,
  type Node,
  type PathKey,
  type SourceFile,
  type TypeNode,
  type VariableDeclaration
} from "@typescript/native/ast";
import {
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isAwaitExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isCatchClause,
  isComputedPropertyName,
  isConditionalExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionLikeDeclaration,
  isIdentifier,
  isIfStatement,
  isMethodDeclaration,
  isNewExpression,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isTemplateSpan,
  isThrowStatement,
  isTypeAssertion,
  isTypeOfExpression,
  isTypePredicateNode,
  isTypeReferenceNode,
  isVariableDeclaration,
  isVoidExpression,
  isWhileStatement
} from "@typescript/native/ast/is";

import { createHiddenShapeReader } from "./hiddenShapeChecks.js";
import { createShownCodeReader } from "./shownCodeChecks.js";
import { createLostOptionReader } from "./lostOptionChecks.js";
import { callbackIn, convertedValues, createHiddenValueReader } from "./hiddenValueChecks.js";

export interface TypeFinding {
  file: string;
  line: number;
  subject: string;
  detail: string;
}

export interface AnalysisShard {
  index: number;
  count: number;
}

export const FINDING_CATEGORIES = [
  "declarations", "expressions", "assertions", "predicates", "indexLosses", "nonNull", "writes", "hiddenText", "lostPromises", "lostOptions", "unknownMatches", "shownCodes", "directives"
] as const;

export type FindingCategory = typeof FINDING_CATEGORIES[number];

export interface TypeEvidence extends Record<FindingCategory, TypeFinding[]> {
  files: number;
  discovered: number;
}

const ITERATORS = /^(Iterable|Iterator|IterableIterator|AsyncIterable|AsyncIterator|AsyncIterableIterator|Generator|AsyncGenerator|IteratorObject|ArrayIterator|SetIterator|MapIterator)$/;
const PROMISES = /^(Promise|PromiseLike)$/;
const READERS = /^(String|Number|Boolean|Object|JSON\.stringify|console\.\w+|Array\.isArray|ArrayBuffer\.isView|Buffer\.isBuffer|Object\.(is|isFrozen|isSealed|isExtensible|getPrototypeOf|getOwnPropertyDescriptor|getOwnPropertyNames|getOwnPropertySymbols|hasOwn|keys))$/;
const WRITERS = /^(Reflect\.(set|defineProperty|setPrototypeOf|construct)|Object\.(assign|defineProperty|defineProperties|setPrototypeOf))$/;
const DIRECTIVE = /@ts-(?:ignore|nocheck|expect-error)\b/g;
const MAX_DEPTH = 4;
const TRANSPARENT_OPERATORS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.QuestionQuestionToken, SyntaxKind.BarBarToken, SyntaxKind.AmpersandAmpersandToken]);
const COMPARISONS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken, SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.InstanceOfKeyword, SyntaxKind.InKeyword
]);
const PRIMITIVE_OR_SIMPLE = TypeFlags.StringLike | TypeFlags.NumberLike | TypeFlags.BigIntLike
  | TypeFlags.BooleanLike | TypeFlags.ESSymbolLike | TypeFlags.VoidLike | TypeFlags.Null
  | TypeFlags.Never | TypeFlags.Unknown;

function calleeName(callee: Expression): string {
  if (isIdentifier(callee)) return callee.text;
  return isPropertyAccessExpression(callee) && isIdentifier(callee.expression)
    ? `${callee.expression.text}.${callee.name.text}`
    : "";
}

function isEvolving(declaration: VariableDeclaration): boolean {
  const statement = declaration.parent?.parent;
  if (statement && (isForOfStatement(statement) || isForInStatement(statement))) return false;
  if (declaration.type) return false;
  const value = declaration.initializer;
  return !value || value.kind === SyntaxKind.NullKeyword || (isArrayLiteralExpression(value) && value.elements.length === 0);
}

function declaredName(node: Node): Identifier | null {
  if (isVariableDeclaration(node)) {
    return isIdentifier(node.name) && (!node.parent || !isCatchClause(node.parent)) && !isEvolving(node) ? node.name : null;
  }
  if (isParameterDeclaration(node) || isBindingElement(node)) return node.name && isIdentifier(node.name) ? node.name : null;
  if (isPropertyAssignment(node) || isPropertyDeclaration(node) || isFunctionDeclaration(node) || isMethodDeclaration(node)) {
    return node.name && isIdentifier(node.name) ? node.name : null;
  }
  return null;
}

function isConstTypeReference(typeNode: TypeNode): boolean {
  return isTypeReferenceNode(typeNode)
    && isIdentifier(typeNode.typeName)
    && typeNode.typeName.text === "const"
    && (!typeNode.typeArguments || typeNode.typeArguments.length === 0);
}

function findEnclosingFunction(node: Node): FunctionLikeDeclaration | undefined {
  let current: Node | undefined = node.parent;
  while (current) {
    if (isFunctionLikeDeclaration(current)) return current;
    current = current.parent;
  }
  return undefined;
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function lineNumberAt(starts: readonly number[], pos: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((starts[mid] ?? Number.POSITIVE_INFINITY) <= pos) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

function nodeStartPos(text: string, node: Node): number {
  let pos = node.pos;
  while (pos < node.end) {
    const ch = text.charCodeAt(pos);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      pos += 1;
      continue;
    }
    if (ch === 47 && text.charCodeAt(pos + 1) === 47) {
      const nl = text.indexOf("\n", pos + 2);
      pos = nl === -1 ? node.end : nl + 1;
      continue;
    }
    if (ch === 47 && text.charCodeAt(pos + 1) === 42) {
      const endComment = text.indexOf("*/", pos + 2);
      pos = endComment === -1 ? node.end : endComment + 2;
      continue;
    }
    break;
  }
  return pos;
}

function nodeText(text: string, node: Node): string {
  return text.slice(nodeStartPos(text, node), node.end).trim();
}

const ID_NAME = /(?:^_?id|Id|ID|_ID)$/;
const IDENTITY_COMPARISONS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken]);

function comparedName(node: Expression): string {
  if (isIdentifier(node)) return node.text;
  if (isPropertyAccessExpression(node)) return node.name.text;
  if (isParenthesizedExpression(node)) return comparedName(node.expression);
  return isBinaryExpression(node) && TRANSPARENT_OPERATORS.has(node.operatorToken.kind) ? comparedName(node.left) : "";
}

function missingKinds(type: Type | undefined): number {
  if (!type || !type.isUnionType()) return 0;
  return type.getTypes().reduce((kinds, part) => kinds | (part.flags & (TypeFlags.Null | TypeFlags.Undefined)), 0);
}

function createEvidenceReader(project: Project, checker: Checker) {
  const program = project.program;
  const visiting = new Set<Type>();
  const packageTypeCache = new Map<Type, boolean>();
  const platformInterfaceCache = new Map<Type, boolean>();
  const stringIndexCache = new Map<Type, boolean>();
  const containsAnyCache: Array<Map<Type, boolean>> = Array.from({ length: MAX_DEPTH + 1 }, () => new Map<Type, boolean>());
  const typeCache = new Map<Node, Type | undefined>();

  const typeOf = (node: Node): Type | undefined => {
    if (typeCache.has(node)) return typeCache.get(node);
    const resolved = checker.getTypeAtLocation(node);
    typeCache.set(node, resolved);
    return resolved;
  };

  const primeTypes = (nodes: readonly Node[]): void => {
    typeCache.clear();
    if (nodes.length === 0) return;
    const types = checker.getTypeAtLocation(nodes);
    for (const [index, node] of nodes.entries()) typeCache.set(node, types[index]);
  };

  const isLibraryPath = (filePath: PathKey): boolean => {
    const meta = program.getSourceFileMetadataByPath(filePath);
    return Boolean(meta?.isDefaultLibrary) || filePath.includes("node_modules/");
  };
  const isPlatformPath = (filePath: PathKey): boolean => {
    const meta = program.getSourceFileMetadataByPath(filePath);
    return Boolean(meta?.isDefaultLibrary) || filePath.includes("node_modules/@types/node/");
  };
  const declaringPaths = (type: Type): PathKey[] => [type.getAliasSymbol(), type.getSymbol()]
    .flatMap(symbol => symbol?.declarations.slice(0, 1) ?? [])
    .map(handle => handle.path);

  const isPackageType = (type: Type): boolean => {
    const cached = packageTypeCache.get(type);
    if (cached !== undefined) return cached;
    const result = declaringPaths(type).some(filePath => isLibraryPath(filePath) && !isPlatformPath(filePath));
    packageTypeCache.set(type, result);
    return result;
  };
  const isPlatformInterface = (type: Type): boolean => {
    const cached = platformInterfaceCache.get(type);
    if (cached !== undefined) return cached;
    const result = type.isClassOrInterface() && declaringPaths(type).some(isPlatformPath);
    platformInterfaceCache.set(type, result);
    return result;
  };
  const argumentsOf = (type: Type): readonly Type[] => {
    const aliasArgs = type.getAliasTypeArguments();
    const all = aliasArgs.length > 0 ? aliasArgs : (type.isTypeReference() ? checker.getTypeArguments(type) : []);
    return ITERATORS.test(type.getAliasSymbol()?.name ?? type.getSymbol()?.name ?? "") ? all.slice(0, 1) : all;
  };
  const isAny = (node: Node): boolean => ((typeOf(node)?.flags ?? 0) & TypeFlags.Any) !== 0;

  let cycleDepth = 0;

  const containsAny = (type: Type | undefined, depth = 0): boolean => {
    if (!type || depth > MAX_DEPTH) return false;
    if ((type.flags & TypeFlags.Any) !== 0) return true;
    const isUnionOrIntersection = type.isUnionType() || type.isIntersectionType();
    if ((type.flags & PRIMITIVE_OR_SIMPLE) !== 0 && !isUnionOrIntersection) return false;
    const cacheForDepth = containsAnyCache[depth];
    const cached = cacheForDepth?.get(type);
    if (cached !== undefined) return cached;
    if (isPackageType(type)) return false;
    if (visiting.has(type)) {
      cycleDepth += 1;
      return false;
    }
    const cyclesBefore = cycleDepth;
    visiting.add(type);
    try {
      let result = false;
      if (type.isUnionType() || type.isIntersectionType()) {
        result = type.getTypes().some(part => containsAny(part, depth + 1));
      } else if (!isPlatformInterface(type) && checker.getSignaturesOfType(type, SignatureKind.Call).some(signature => containsAny(checker.getReturnTypeOfSignature(signature), depth + 1))) {
        result = true;
      } else {
        result = argumentsOf(type).some(part => containsAny(part, depth + 1));
      }
      if (cycleDepth === cyclesBefore && cacheForDepth) cacheForDepth.set(type, result);
      return result;
    } finally {
      visiting.delete(type);
    }
  };

  const sameShape = (left: Type, right: Type): boolean => {
    if (!left.isTypeReference() || !right.isTypeReference()) return false;
    const isList = (type: Type) => /^(Readonly)?Array$/.test(type.getSymbol()?.name ?? "");
    const symbol = left.getSymbol()?.id;
    return (symbol !== undefined && symbol === right.getSymbol()?.id) || (isList(left) && isList(right));
  };
  const claimsType = (source: Type, target: Type, depth = 0): boolean => {
    if (depth > MAX_DEPTH || (target.flags & (TypeFlags.Any | TypeFlags.Unknown)) !== 0) return false;
    if ((source.flags & TypeFlags.Any) !== 0) return true;
    if (source.isUnionType()) return source.getTypes().some(part => claimsType(part, target, depth + 1));
    if (target.isUnionType()) {
      const matching = target.getTypes().filter(part => sameShape(source, part));
      return matching.length > 0 && matching.every(part => claimsType(source, part, depth + 1));
    }
    if (!sameShape(source, target)) return false;
    const expected = argumentsOf(target);
    return argumentsOf(source).some((part, index) => {
      const slot = expected[index];
      return slot !== undefined && claimsType(part, slot, depth + 1);
    });
  };

  const isReadOnlyArgument = (call: CallExpression | NewExpression, argument: Expression): boolean => {
    const signature = checker.getResolvedSignature(call);
    const declaration = signature?.declaration;
    if (!signature || !declaration) return false;
    const index = (call.arguments ?? []).findIndex(candidate => candidate === argument);
    const parameters = signature.getParameters();
    const parameter = parameters[Math.min(index, parameters.length - 1)];
    if (!parameter) return false;
    let type = checker.getTypeOfSymbolAtLocation(parameter, call);
    const declared = parameter.valueDeclaration?.resolve(project);
    if (declared && isParameterDeclaration(declared) && declared.dotDotDotToken && type.isTypeReference()) {
      type = checker.getTypeArguments(type)[0] ?? type;
    }
    if ((type.flags & TypeFlags.Unknown) !== 0) return true;
    return (type.flags & TypeFlags.Any) !== 0
      && isLibraryPath(declaration.path)
      && (READERS.test(calleeName(call.expression)) || parameter.name === "reason");
  };

  const unwrapAwaited = (type: Type | undefined, depth = 0): Type | undefined => {
    if (!type || depth > MAX_DEPTH) return type;
    if (type.isTypeReference() && PROMISES.test(type.getSymbol()?.name ?? "")) {
      const inner = checker.getTypeArguments(type)[0];
      return inner ? unwrapAwaited(inner, depth + 1) : type;
    }
    return type;
  };

  const returnTypeOf = (expression: Expression): Type | undefined => {
    const parent = expression.parent;
    if (!parent) return undefined;
    const owner = isReturnStatement(parent) ? findEnclosingFunction(parent) : (isFunctionLikeDeclaration(parent) ? parent : undefined);
    if (!owner) return undefined;
    const signature = checker.getSignatureFromDeclaration(owner);
    if (!signature) return undefined;
    const result = checker.getReturnTypeOfSignature(signature);
    const isAsync = owner.modifiers?.some(modifier => modifier.kind === SyntaxKind.AsyncKeyword) ?? false;
    return isAsync ? unwrapAwaited(result) : result;
  };
  const isReturned = (expression: Expression): boolean => {
    const parent = expression.parent;
    return Boolean(parent && (isReturnStatement(parent) || (isArrowFunction(parent) && parent.body === expression)));
  };

  const isSafeUse = (expression: Expression): boolean => {
    const parent = expression.parent;
    if (!parent) return false;
    if (isExpressionStatement(parent) || isVoidExpression(parent) || isThrowStatement(parent) || isTemplateSpan(parent)) return true;
    if (isParenthesizedExpression(parent) || isAwaitExpression(parent)) return isSafeUse(parent);
    if ((isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) && parent.expression === expression && isAny(parent)) return isSafeUse(parent);
    if (isBinaryExpression(parent) && TRANSPARENT_OPERATORS.has(parent.operatorToken.kind) && isAny(parent)) return isSafeUse(parent);
    if (isReturned(expression)) return ((returnTypeOf(expression)?.flags ?? 0) & TypeFlags.Unknown) !== 0;
    if ((isCallExpression(parent) || isNewExpression(parent)) && parent.expression !== expression) return isReadOnlyArgument(parent, expression);
    if (isAsExpression(parent) && parent.type.kind === SyntaxKind.UnknownKeyword) return true;
    const expected = checker.getContextualType(expression);
    if (expected && (expected.flags & (TypeFlags.Unknown | TypeFlags.Any)) !== 0) return true;
    if (isTypeOfExpression(parent) || isPrefixUnaryExpression(parent)) return true;
    if ((isIfStatement(parent) || isWhileStatement(parent)) && parent.expression === expression) return true;
    if (isBinaryExpression(parent) && COMPARISONS.has(parent.operatorToken.kind)) return true;
    if (isConditionalExpression(parent)) return parent.condition === expression || (isAny(parent) && isSafeUse(parent));
    return false;
  };

  const anyRoot = (node: Node): Expression | null => {
    if (isCallExpression(node) || isNewExpression(node)) return isAny(node) ? node : null;
    if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node) && !isAwaitExpression(node)) return null;
    const parent = node.parent;
    if (parent && isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === SyntaxKind.EqualsToken) return null;
    return isAny(node) && !isAny(node.expression) ? node : null;
  };
  const usedValue = (node: Node): Expression | null => {
    if (!isCallExpression(node) && !isNewExpression(node) && !isIdentifier(node)
      && !isPropertyAccessExpression(node) && !isElementAccessExpression(node) && !isAwaitExpression(node)) return null;
    const parent = node.parent;
    if (!parent || isShorthandPropertyAssignment(parent)) return null;
    if ("name" in parent && parent.name === node) return null;
    if ("propertyName" in parent && parent.propertyName === node) return null;
    return isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === SyntaxKind.EqualsToken ? null : node;
  };

  const stringIndexOf = (type: Type): Type | undefined =>
    checker.getIndexInfosOfType(type).find(info => (info.keyType.flags & TypeFlags.String) !== 0)?.valueType;

  const optionalUnknown = (type: Type | undefined): boolean =>
    Boolean(type && type.isUnionType() && type.getTypes().some(part => (part.flags & TypeFlags.Unknown) !== 0));

  const hasStringIndexAnyOrUnknown = (source: Type): boolean => {
    if ((source.flags & (TypeFlags.Object | TypeFlags.StructuredOrInstantiable)) === 0) return false;
    const cached = stringIndexCache.get(source);
    if (cached !== undefined) return cached;
    const valueType = stringIndexOf(source);
    const result = Boolean(valueType && (valueType.flags & (TypeFlags.Unknown | TypeFlags.Any)) !== 0);
    stringIndexCache.set(source, result);
    return result;
  };
  const isShapeless = (source: Type): boolean => (source.flags & TypeFlags.NonPrimitive) !== 0;
  const losesIndex = (source: Type, target: Type): boolean => {
    if (!hasStringIndexAnyOrUnknown(source) && !isShapeless(source)) return false;
    const candidates = target.isUnionType() ? target.getTypes() : [target];
    if (candidates.some(part => stringIndexOf(part) !== undefined || (part.flags & (TypeFlags.Unknown | TypeFlags.TypeParameter | TypeFlags.NonPrimitive)) !== 0)) return false;
    return candidates.some(part => checker.getPropertiesOfType(part).some(property => {
      if ((property.flags & SymbolFlags.Optional) === 0 || checker.getPropertyOfType(source, property.name)) return false;
      const propType = checker.getTypeOfSymbol(property);
      return Boolean(propType && (propType.flags & TypeFlags.Unknown) === 0 && !optionalUnknown(propType));
    }));
  };
  const isEmptyContainer = (expression: Expression): boolean => isNewExpression(expression) && (expression.arguments ?? []).length === 0;

  const isProvenAssign = (call: CallExpression): boolean => {
    const [target, ...sources] = call.arguments;
    if (!target) return false;
    const targetType = typeOf(target);
    if (!targetType) return false;
    const isFresh = isObjectLiteralExpression(target) && target.properties.length === 0;
    return sources.every(source => {
      if (isSpreadElement(source)) return false;
      const type = typeOf(source);
      if (!type || containsAny(type) || (type.flags & TypeFlags.TypeParameter) !== 0) return false;
      if (isFresh) return sources.length === 1;
      if (stringIndexOf(type) && !stringIndexOf(targetType)) return false;
      return checker.getPropertiesOfType(type).every(property => {
        const slot = checker.getPropertyOfType(targetType, property.name);
        return !slot || checker.isTypeAssignableTo(checker.getTypeOfSymbolAtLocation(property, source), checker.getTypeOfSymbolAtLocation(slot, target));
      });
    });
  };

  const writesUnknownKey = (node: Node): boolean => {
    if (!isObjectLiteralExpression(node) || !node.properties.some(property => isPropertyAssignment(property) && isComputedPropertyName(property.name) && !isLiteralKey(property.name.expression))) return false;
    const slot = isReturned(node) ? returnTypeOf(node) : checker.getContextualType(node);
    if (!slot || (slot.flags & (TypeFlags.Unknown | TypeFlags.Any | TypeFlags.NonPrimitive | TypeFlags.TypeParameter)) !== 0) return false;
    const candidates = (slot.isUnionType() ? slot.getTypes() : [slot]).filter(part => (part.flags & TypeFlags.Object) !== 0);
    return candidates.length > 0 && candidates.every(part => stringIndexOf(part) === undefined && checker.getPropertiesOfType(part).length > 0);
  };
  const isLiteralKey = (key: Expression): boolean => {
    const type = checker.getTypeAtLocation(key);
    return Boolean(type && !type.isUnionType() && (type.flags & (TypeFlags.StringLiteral | TypeFlags.NumberLiteral | TypeFlags.UniqueESSymbol)) !== 0);
  };

  const hidden = createHiddenValueReader(checker, typeOf);
  const hiddenShape = createHiddenShapeReader(checker, { isPackageType, argumentsOf, losesIndex });
  const options = createLostOptionReader(checker, isPackageType, unwrapAwaited);

  return {
    primeTypes,
    hidden,
    shownCode: createShownCodeReader(checker, typeOf),
    declaration(node: Node): { name: Identifier; type: Type } | null {
      const name = declaredName(node);
      if (!name) return null;
      const type = typeOf(name);
      if (!type || !containsAny(type)) return null;
      const expected = isPropertyAssignment(node) ? checker.getContextualType(node.initializer) : undefined;
      return !(expected && !containsAny(expected)) ? { name, type } : null;
    },
    expression(node: Node): string | null {
      const root = anyRoot(node);
      if (root) return isSafeUse(root) ? null : "any";
      const value = usedValue(node);
      if (!value) return null;
      const type = typeOf(value);
      if (!type || (type.flags & TypeFlags.Any) !== 0 || !containsAny(type) || isEmptyContainer(value)) return null;
      const slot = isReturned(value) ? returnTypeOf(value) : checker.getContextualType(value);
      if (!slot || !claimsType(type, slot)) return null;
      return `${checker.typeToString(type)} -> ${checker.typeToString(slot)}`;
    },
    indexLoss(node: Node): string | null {
      const value = usedValue(node);
      if (!value) return null;
      const type = typeOf(value);
      if (!type || (type.flags & TypeFlags.Any) !== 0) return null;
      const slot = isReturned(value) ? returnTypeOf(value) : checker.getContextualType(value);
      const path = slot ? hiddenShape(type, slot) : null;
      return slot && path !== null ? `${path && `${path}: `}${checker.typeToString(type)} -> ${checker.typeToString(slot)}` : null;
    },
    lostOption(node: Node, isTest: boolean): string | null {
      const value = node.parent && isShorthandPropertyAssignment(node.parent) && isIdentifier(node) ? node : usedValue(node);
      const type = value ? typeOf(value) : undefined;
      if (!value || !type || (isPropertyAccessExpression(value.parent) && value.parent.expression === value) || !options.canLose(type)) return null;
      const alternative = isBinaryExpression(value.parent) && value.parent.operatorToken.kind !== SyntaxKind.EqualsToken;
      const slot = isReturned(value) ? returnTypeOf(value) : checker.getContextualType(alternative ? value.parent : value);
      return slot ? options.lost(value, type, slot, isTest) : null;
    },
    unknownMatch(node: Node): string | null {
      if (!isBinaryExpression(node) || !IDENTITY_COMPARISONS.has(node.operatorToken.kind)) return null;
      const names = [node.left, node.right].map(comparedName);
      const [left, right] = names;
      if (!names.some(name => ID_NAME.test(name)) || (left === right && left !== "id")) return null;
      const missing = [node.left, node.right].map(side => missingKinds(typeOf(side)));
      return ((missing[0] ?? 0) & (missing[1] ?? 0)) === 0 ? null : "doua id-uri necunoscute ies egale; foloseste sameKnownId";
    },
    assertion(node: Node, sourceText: string): string | null {
      if (!(isAsExpression(node) || isTypeAssertion(node)) || isConstTypeReference(node.type)) return null;
      const target = checker.getTypeFromTypeNode(node.type);
      if (!target || (target.flags & TypeFlags.Unknown) !== 0) return null;
      const source = typeOf(node.expression);
      if (!source) return null;
      const isProven = (source.flags & TypeFlags.Any) === 0 && !containsAny(source) && checker.isTypeAssignableTo(source, target) && !losesIndex(source, target);
      return isProven ? null : `${checker.typeToString(source)} -> ${nodeText(sourceText, node.type)}`;
    },
    write(node: Node): string | null {
      if (writesUnknownKey(node)) return "camp cu nume calculat";
      if (isNewExpression(node)) return calleeName(node.expression) === "Proxy" ? "Proxy" : null;
      if (!isCallExpression(node)) return null;
      const name = calleeName(node.expression);
      return WRITERS.test(name) && !(name === "Object.assign" && isProvenAssign(node)) ? name : null;
    },
    typeText: (type: Type) => checker.typeToString(type)
  };
}

function collectBatchTargets(source: SourceFile): Node[] {
  const seen = new Set<Node>();
  const add = (node: Node): void => {
    if (!seen.has(node)) seen.add(node);
  };
  const visit = (node: Node): void => {
    const name = declaredName(node);
    if (name) add(name);
    if (isCallExpression(node) || isNewExpression(node)) {
      add(node);
      if (isCallExpression(node) && calleeName(node.expression) === "Object.assign") {
        for (const arg of node.arguments) add(arg);
      }
    } else if (isPropertyAccessExpression(node) || isElementAccessExpression(node) || isAwaitExpression(node)) {
      add(node);
      add(node.expression);
    } else if (isIdentifier(node)) {
      const parent = node.parent;
      if (parent && !isShorthandPropertyAssignment(parent)
        && !("name" in parent && parent.name === node)
        && !("propertyName" in parent && parent.propertyName === node)) {
        add(node);
      }
    } else if (isAsExpression(node) || isTypeAssertion(node) || isExpressionStatement(node) || isVoidExpression(node)) {
      add(node.expression);
    }
    for (const value of convertedValues(node)) add(value);
    const callback = callbackIn(node);
    if (callback) add(callback);
    node.forEachChild(visit);
  };
  visit(source);
  return [...seen];
}

export function emptyEvidence(): TypeEvidence {
  return { files: 0, discovered: 0, declarations: [], expressions: [], assertions: [], predicates: [], indexLosses: [], nonNull: [], writes: [], hiddenText: [], lostPromises: [], lostOptions: [], unknownMatches: [], shownCodes: [], directives: [] };
}

export function analyzeTypeEvidence(root: string, tsconfig = "tsconfig.json", shard: AnalysisShard = { index: 0, count: 1 }): TypeEvidence {
  const resolvedRoot = path.resolve(root);
  const tsconfigPath = path.join(resolvedRoot, tsconfig);
  const api = new API({ cwd: resolvedRoot });
  const snapshot = api.createSnapshot({ openProjects: [tsconfigPath] });
  try {
    const project = snapshot.getProjects()[0];
    if (!project) throw new Error(`Configuratia ${tsconfig} nu s-a putut citi`);
    const reader = createEvidenceReader(project, project.checker);
    const evidence = emptyEvidence();

    for (const fileName of project.program.getSourceFileNames()) {
      const relative = path.relative(resolvedRoot, fileName).replaceAll("\\", "/");
      if (!relative || relative.startsWith("../") || relative.includes("node_modules/") || relative.endsWith(".d.ts")) continue;
      evidence.discovered += 1;
      if (evidence.discovered % shard.count !== shard.index) continue;
      const source = project.program.getSourceFile(fileName);
      if (!source) continue;
      evidence.files += 1;
      const sourceText = source.text;
      const lineStarts = buildLineStarts(sourceText);
      reader.primeTypes(collectBatchTargets(source));

      const finding = (node: Node, subject: string, detail: string): TypeFinding => ({
        file: relative,
        line: lineNumberAt(lineStarts, nodeStartPos(sourceText, node)),
        subject: subject.replace(/\s+/g, " ").slice(0, 70),
        detail: detail.replace(/\s+/g, " ").slice(0, 140)
      });

      const visit = (node: Node): void => {
        const declared = reader.declaration(node);
        if (declared) evidence.declarations.push(finding(node, declared.name.text, reader.typeText(declared.type)));
        const used = reader.expression(node);
        if (used) evidence.expressions.push(finding(node, nodeText(sourceText, node), used));
        const loss = reader.indexLoss(node);
        if (loss) evidence.indexLosses.push(finding(node, nodeText(sourceText, node), loss));
        const asserted = reader.assertion(node, sourceText);
        if (asserted) evidence.assertions.push(finding(node, nodeText(sourceText, node), asserted));
        const write = reader.write(node);
        if (write) evidence.writes.push(finding(node, nodeText(sourceText, node), write));
        const text = reader.hidden.text(node);
        if (text) evidence.hiddenText.push(finding(node, nodeText(sourceText, node), text));
        const promise = reader.hidden.promise(node);
        if (promise) evidence.lostPromises.push(finding(node, nodeText(sourceText, node), promise));
        const match = reader.unknownMatch(node);
        if (match) evidence.unknownMatches.push(finding(node, nodeText(sourceText, node), match));
        const code = reader.shownCode(node);
        if (code) evidence.shownCodes.push(finding(node, nodeText(sourceText, node), code));
        const option = reader.lostOption(node, relative.startsWith("test/"));
        if (option) evidence.lostOptions.push(finding(node, nodeText(sourceText, node), option));
        if (isTypePredicateNode(node) && node.parent && "body" in node.parent && node.parent.body) {
          evidence.predicates.push(finding(node, nodeText(sourceText, node), node.assertsModifier ? "asserts" : "is"));
        }
        if (isNonNullExpression(node)) evidence.nonNull.push(finding(node, nodeText(sourceText, node), "!"));
        node.forEachChild(visit);
      };
      visit(source);

      if (sourceText.includes("@ts-")) {
        for (const match of sourceText.matchAll(DIRECTIVE)) {
          const line = lineNumberAt(lineStarts, match.index ?? 0);
          evidence.directives.push({ file: relative, line, subject: match[0], detail: "directiva" });
        }
      }
    }
    return evidence;
  } finally {
    snapshot.dispose();
    api.close();
  }
}
