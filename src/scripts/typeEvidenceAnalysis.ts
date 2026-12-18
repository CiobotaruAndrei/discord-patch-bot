import path from "node:path";
import ts from "typescript";

export interface TypeFinding {
  file: string;
  line: number;
  subject: string;
  detail: string;
}

export interface TypeEvidence {
  files: number;
  declarations: TypeFinding[];
  expressions: TypeFinding[];
  assertions: TypeFinding[];
  predicates: TypeFinding[];
  indexLosses: TypeFinding[];
  nonNull: TypeFinding[];
  writes: TypeFinding[];
  directives: TypeFinding[];
}

const ITERATORS = /^(Iterable|Iterator|IterableIterator|AsyncIterable|AsyncIterator|AsyncIterableIterator|Generator|AsyncGenerator|IteratorObject|ArrayIterator|SetIterator|MapIterator)$/;
const READERS = /^(String|Number|Boolean|Object|JSON\.stringify|console\.\w+|Array\.isArray|ArrayBuffer\.isView|Buffer\.isBuffer|Object\.(is|isFrozen|isSealed|isExtensible|getPrototypeOf|getOwnPropertyDescriptor|getOwnPropertyNames|getOwnPropertySymbols|hasOwn|keys))$/;
const WRITERS = /^(Reflect\.(set|defineProperty|setPrototypeOf|construct)|Object\.(assign|defineProperty|defineProperties|setPrototypeOf))$/;
const DIRECTIVE = /@ts-(?:ignore|nocheck|expect-error)\b/g;
const MAX_DEPTH = 4;
const TRANSPARENT_OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken]);
const COMPARISONS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.InstanceOfKeyword, ts.SyntaxKind.InKeyword
]);

function isReference(type: ts.Type): type is ts.TypeReference {
  return (type.flags & ts.TypeFlags.Object) !== 0
    && "objectFlags" in type && typeof type.objectFlags === "number"
    && (type.objectFlags & ts.ObjectFlags.Reference) !== 0;
}

function calleeName(callee: ts.Expression): string {
  if (ts.isIdentifier(callee)) return callee.text;
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
    ? `${callee.expression.text}.${callee.name.text}`
    : "";
}

function isEvolving(declaration: ts.VariableDeclaration): boolean {
  const statement = declaration.parent.parent;
  if (statement && (ts.isForOfStatement(statement) || ts.isForInStatement(statement))) return false;
  if (declaration.type) return false;
  const value = declaration.initializer;
  return !value || value.kind === ts.SyntaxKind.NullKeyword || (ts.isArrayLiteralExpression(value) && value.elements.length === 0);
}

function declaredName(node: ts.Node): ts.Identifier | null {
  if (ts.isVariableDeclaration(node)) {
    return ts.isIdentifier(node.name) && !ts.isCatchClause(node.parent) && !isEvolving(node) ? node.name : null;
  }
  if (ts.isParameter(node) || ts.isBindingElement(node)) return ts.isIdentifier(node.name) ? node.name : null;
  if (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
    return node.name && ts.isIdentifier(node.name) ? node.name : null;
  }
  return null;
}

function createEvidenceReader(program: ts.Program) {
  const checker = program.getTypeChecker();
  const visiting = new Set<ts.Type>();
  const packageTypeCache = new Map<ts.Type, boolean>();
  const platformInterfaceCache = new Map<ts.Type, boolean>();
  const stringIndexCache = new Map<ts.Type, boolean>();
  const containsAnyCache: Array<Map<ts.Type, boolean>> = Array.from({ length: MAX_DEPTH + 1 }, () => new Map<ts.Type, boolean>());

  const isLibrary = (file: ts.SourceFile): boolean => program.isSourceFileDefaultLibrary(file) || file.fileName.includes("node_modules/");
  const declaringFiles = (type: ts.Type): ts.SourceFile[] => [type.aliasSymbol, type.getSymbol()]
    .flatMap(symbol => symbol?.declarations?.slice(0, 1) ?? [])
    .map(declaration => declaration.getSourceFile());
  const isPlatform = (file: ts.SourceFile): boolean => program.isSourceFileDefaultLibrary(file) || file.fileName.includes("node_modules/@types/node/");
  const isPackageType = (type: ts.Type): boolean => {
    const cached = packageTypeCache.get(type);
    if (cached !== undefined) return cached;
    const result = declaringFiles(type).some(file => isLibrary(file) && !isPlatform(file));
    packageTypeCache.set(type, result);
    return result;
  };
  const isPlatformInterface = (type: ts.Type): boolean => {
    const cached = platformInterfaceCache.get(type);
    if (cached !== undefined) return cached;
    const result = type.isClassOrInterface() && declaringFiles(type).some(isPlatform);
    platformInterfaceCache.set(type, result);
    return result;
  };
  const argumentsOf = (type: ts.Type): readonly ts.Type[] => {
    const all = type.aliasTypeArguments ?? (isReference(type) ? checker.getTypeArguments(type) : []);
    return ITERATORS.test(type.aliasSymbol?.name ?? type.getSymbol()?.name ?? "") ? all.slice(0, 1) : all;
  };
  const isAny = (node: ts.Node): boolean => (checker.getTypeAtLocation(node).flags & ts.TypeFlags.Any) !== 0;

  const PRIMITIVE_OR_SIMPLE = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike
    | ts.TypeFlags.BooleanLike | ts.TypeFlags.ESSymbolLike | ts.TypeFlags.VoidLike | ts.TypeFlags.Null
    | ts.TypeFlags.Never | ts.TypeFlags.Unknown;

  let cycleDepth = 0;

  const containsAny = (type: ts.Type, depth = 0): boolean => {
    if (depth > MAX_DEPTH) return false;
    if (type.flags & ts.TypeFlags.Any) return true;
    if ((type.flags & PRIMITIVE_OR_SIMPLE) !== 0 && !type.isUnionOrIntersection()) return false;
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
      if (type.isUnionOrIntersection()) {
        result = type.types.some(part => containsAny(part, depth + 1));
      } else if (!isPlatformInterface(type) && checker.getSignaturesOfType(type, ts.SignatureKind.Call).some(signature => containsAny(checker.getReturnTypeOfSignature(signature), depth + 1))) {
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

  const sameShape = (left: ts.Type, right: ts.Type): boolean => {
    if (!isReference(left) || !isReference(right)) return false;
    const isList = (type: ts.Type) => /^(Readonly)?Array$/.test(type.getSymbol()?.name ?? "");
    return left.getSymbol() === right.getSymbol() || (isList(left) && isList(right));
  };
  const claimsType = (source: ts.Type, target: ts.Type, depth = 0): boolean => {
    if (depth > MAX_DEPTH || (target.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return false;
    if (source.flags & ts.TypeFlags.Any) return true;
    if (source.isUnion()) return source.types.some(part => claimsType(part, target, depth + 1));
    if (target.isUnion()) {
      const matching = target.types.filter(part => sameShape(source, part));
      return matching.length > 0 && matching.every(part => claimsType(source, part, depth + 1));
    }
    if (!sameShape(source, target)) return false;
    const expected = argumentsOf(target);
    return argumentsOf(source).some((part, index) => {
      const slot = expected[index];
      return slot !== undefined && claimsType(part, slot, depth + 1);
    });
  };

  const isReadOnlyArgument = (call: ts.CallExpression | ts.NewExpression, argument: ts.Expression): boolean => {
    const signature = checker.getResolvedSignature(call);
    const declaration = signature?.getDeclaration();
    if (!signature || !declaration) return false;
    const index = (call.arguments ?? []).findIndex(candidate => candidate === argument);
    const parameters = signature.getParameters();
    const parameter = parameters[Math.min(index, parameters.length - 1)];
    if (!parameter) return false;
    let type = checker.getTypeOfSymbolAtLocation(parameter, call);
    const declared = parameter.valueDeclaration;
    if (declared && ts.isParameter(declared) && declared.dotDotDotToken && isReference(type)) type = checker.getTypeArguments(type)[0] ?? type;
    if (type.flags & ts.TypeFlags.Unknown) return true;
    return (type.flags & ts.TypeFlags.Any) !== 0
      && isLibrary(declaration.getSourceFile())
      && (READERS.test(calleeName(call.expression)) || parameter.name === "reason");
  };

  const returnTypeOf = (expression: ts.Expression): ts.Type | undefined => {
    const parent = expression.parent;
    const owner = ts.isReturnStatement(parent) ? ts.findAncestor(parent, ts.isFunctionLike) : parent;
    if (!owner || !ts.isFunctionLike(owner)) return undefined;
    const signature = checker.getSignatureFromDeclaration(owner);
    if (!signature) return undefined;
    const result = checker.getReturnTypeOfSignature(signature);
    const isAsync = ts.canHaveModifiers(owner) && (ts.getModifiers(owner)?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword) ?? false);
    return isAsync ? checker.getAwaitedType(result) : result;
  };
  const isReturned = (expression: ts.Expression): boolean => ts.isReturnStatement(expression.parent)
    || (ts.isArrowFunction(expression.parent) && expression.parent.body === expression);

  const isSafeUse = (expression: ts.Expression): boolean => {
    const parent = expression.parent;
    if (ts.isExpressionStatement(parent) || ts.isVoidExpression(parent) || ts.isThrowStatement(parent) || ts.isTemplateSpan(parent)) return true;
    if (ts.isParenthesizedExpression(parent) || ts.isAwaitExpression(parent)) return isSafeUse(parent);
    if ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === expression && isAny(parent)) return isSafeUse(parent);
    if (ts.isBinaryExpression(parent) && TRANSPARENT_OPERATORS.has(parent.operatorToken.kind) && isAny(parent)) return isSafeUse(parent);
    if (isReturned(expression)) return ((returnTypeOf(expression)?.flags ?? 0) & ts.TypeFlags.Unknown) !== 0;
    if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression !== expression) return isReadOnlyArgument(parent, expression);
    if (ts.isAsExpression(parent) && parent.type.kind === ts.SyntaxKind.UnknownKeyword) return true;
    const expected = checker.getContextualType(expression);
    if (expected && (expected.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !== 0) return true;
    if (ts.isTypeOfExpression(parent) || ts.isPrefixUnaryExpression(parent)) return true;
    if ((ts.isIfStatement(parent) || ts.isWhileStatement(parent)) && parent.expression === expression) return true;
    if (ts.isBinaryExpression(parent) && COMPARISONS.has(parent.operatorToken.kind)) return true;
    if (ts.isConditionalExpression(parent)) return parent.condition === expression || (isAny(parent) && isSafeUse(parent));
    return false;
  };

  const anyRoot = (node: ts.Node): ts.Expression | null => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) return isAny(node) ? node : null;
    if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node) && !ts.isAwaitExpression(node)) return null;
    if (ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) return null;
    return isAny(node) && !isAny(node.expression) ? node : null;
  };
  const usedValue = (node: ts.Node): ts.Expression | null => {
    if (!ts.isCallExpression(node) && !ts.isNewExpression(node) && !ts.isIdentifier(node)
      && !ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node) && !ts.isAwaitExpression(node)) return null;
    const parent = node.parent;
    if (ts.isShorthandPropertyAssignment(parent)) return null;
    if ("name" in parent && parent.name === node) return null;
    if ("propertyName" in parent && parent.propertyName === node) return null;
    return ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ? null : node;
  };
  const optionalUnknown = (type: ts.Type): boolean => type.isUnion() && type.types.some(part => (part.flags & ts.TypeFlags.Unknown) !== 0);
  const hasStringIndexAnyOrUnknown = (source: ts.Type): boolean => {
    if ((source.flags & (ts.TypeFlags.Object | ts.TypeFlags.StructuredOrInstantiable)) === 0) return false;
    const cached = stringIndexCache.get(source);
    if (cached !== undefined) return cached;
    const index = checker.getIndexInfoOfType(source, ts.IndexKind.String);
    const result = Boolean(index && (index.type.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !== 0);
    stringIndexCache.set(source, result);
    return result;
  };
  const losesIndex = (source: ts.Type, target: ts.Type): boolean => {
    if (!hasStringIndexAnyOrUnknown(source)) return false;
    const candidates = target.isUnion() ? target.types : [target];
    if (candidates.some(part => checker.getIndexInfoOfType(part, ts.IndexKind.String) || (part.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter | ts.TypeFlags.NonPrimitive)) !== 0)) return false;
    return candidates.some(part => checker.getPropertiesOfType(part).some(property => (property.flags & ts.SymbolFlags.Optional) !== 0
      && !checker.getPropertyOfType(source, property.name)
      && (checker.getTypeOfSymbol(property).flags & ts.TypeFlags.Unknown) === 0
      && !optionalUnknown(checker.getTypeOfSymbol(property))));
  };
  const isEmptyContainer = (expression: ts.Expression): boolean => ts.isNewExpression(expression) && (expression.arguments ?? []).length === 0;

  const isProvenAssign = (call: ts.CallExpression): boolean => {
    const [target, ...sources] = call.arguments;
    if (!target) return false;
    const targetType = checker.getTypeAtLocation(target);
    const isFresh = ts.isObjectLiteralExpression(target) && target.properties.length === 0;
    return sources.every(source => {
      if (ts.isSpreadElement(source)) return false;
      const type = checker.getTypeAtLocation(source);
      if (containsAny(type) || (type.flags & ts.TypeFlags.TypeParameter) !== 0) return false;
      if (isFresh) return sources.length === 1;
      return checker.getPropertiesOfType(type).every(property => {
        const slot = checker.getPropertyOfType(targetType, property.name);
        return !slot || checker.isTypeAssignableTo(checker.getTypeOfSymbolAtLocation(property, source), checker.getTypeOfSymbolAtLocation(slot, target));
      });
    });
  };

  return {
    declaration(node: ts.Node): { name: ts.Identifier; type: ts.Type } | null {
      const name = declaredName(node);
      if (!name) return null;
      const type = checker.getTypeAtLocation(name);
      if (!containsAny(type)) return null;
      const expected = ts.isPropertyAssignment(node) ? checker.getContextualType(node.initializer) : undefined;
      return !(expected && !containsAny(expected)) ? { name, type } : null;
    },
    expression(node: ts.Node): string | null {
      const root = anyRoot(node);
      if (root) return isSafeUse(root) ? null : "any";
      const value = usedValue(node);
      if (!value) return null;
      const type = checker.getTypeAtLocation(value);
      if ((type.flags & ts.TypeFlags.Any) !== 0 || !containsAny(type) || isEmptyContainer(value)) return null;
      const slot = isReturned(value) ? returnTypeOf(value) : checker.getContextualType(value);
      if (!slot || !claimsType(type, slot)) return null;
      return `${checker.typeToString(type)} -> ${checker.typeToString(slot)}`;
    },
    indexLoss(node: ts.Node): string | null {
      const value = usedValue(node);
      if (!value) return null;
      const type = checker.getTypeAtLocation(value);
      if (!hasStringIndexAnyOrUnknown(type)) return null;
      const slot = isReturned(value) ? returnTypeOf(value) : checker.getContextualType(value);
      return slot && losesIndex(type, slot) ? `${checker.typeToString(type)} -> ${checker.typeToString(slot)}` : null;
    },
    assertion(node: ts.Node): string | null {
      if (!(ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) || ts.isConstTypeReference(node.type)) return null;
      const target = checker.getTypeFromTypeNode(node.type);
      if (target.flags & ts.TypeFlags.Unknown) return null;
      const source = checker.getTypeAtLocation(node.expression);
      const isProven = (source.flags & ts.TypeFlags.Any) === 0 && !containsAny(source) && checker.isTypeAssignableTo(source, target);
      return isProven ? null : `${checker.typeToString(source)} -> ${node.type.getText()}`;
    },
    write(node: ts.Node): string | null {
      if (ts.isNewExpression(node)) return calleeName(node.expression) === "Proxy" ? "Proxy" : null;
      if (!ts.isCallExpression(node)) return null;
      const name = calleeName(node.expression);
      return WRITERS.test(name) && !(name === "Object.assign" && isProvenAssign(node)) ? name : null;
    },
    typeText: (type: ts.Type) => checker.typeToString(type)
  };
}

export function createEvidenceProgram(root: string, tsconfig = "tsconfig.json"): ts.Program {
  const config = ts.getParsedCommandLineOfConfigFile(path.join(root, tsconfig), { noEmit: true }, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(diagnostic) {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
    }
  });
  if (!config) throw new Error(`Configuratia ${tsconfig} nu s-a putut citi`);
  return ts.createProgram(config.fileNames, config.options);
}

export function analyzeTypeEvidence(root: string, program: ts.Program = createEvidenceProgram(root)): TypeEvidence {
  const reader = createEvidenceReader(program);
  const prefix = `${path.resolve(root).replaceAll("\\", "/")}/`;
  const evidence: TypeEvidence = { files: 0, declarations: [], expressions: [], assertions: [], predicates: [], indexLosses: [], nonNull: [], writes: [], directives: [] };

  for (const source of program.getSourceFiles()) {
    const file = source.fileName.slice(prefix.length);
    if (!source.fileName.startsWith(prefix) || file.includes("node_modules/") || file.endsWith(".d.ts")) continue;
    evidence.files += 1;
    const finding = (node: ts.Node, subject: string, detail: string): TypeFinding => ({
      file,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      subject: subject.replace(/\s+/g, " ").slice(0, 70),
      detail: detail.replace(/\s+/g, " ").slice(0, 140)
    });
    const visit = (node: ts.Node): void => {
      const declared = reader.declaration(node);
      if (declared) evidence.declarations.push(finding(node, declared.name.text, reader.typeText(declared.type)));
      const used = reader.expression(node);
      if (used) evidence.expressions.push(finding(node, node.getText(source), used));
      const loss = reader.indexLoss(node);
      if (loss) evidence.indexLosses.push(finding(node, node.getText(source), loss));
      const asserted = reader.assertion(node);
      if (asserted) evidence.assertions.push(finding(node, node.getText(source), asserted));
      const write = reader.write(node);
      if (write) evidence.writes.push(finding(node, node.getText(source), write));
      if (ts.isTypePredicateNode(node) && "body" in node.parent && node.parent.body) evidence.predicates.push(finding(node, node.getText(source), node.assertsModifier ? "asserts" : "is"));
      if (ts.isNonNullExpression(node)) evidence.nonNull.push(finding(node, node.getText(source), "!"));
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (source.text.includes("@ts-")) {
      for (const match of source.text.matchAll(DIRECTIVE)) {
        const line = source.getLineAndCharacterOfPosition(match.index).line + 1;
        evidence.directives.push({ file, line, subject: match[0], detail: "directiva" });
      }
    }
  }
  return evidence;
}
