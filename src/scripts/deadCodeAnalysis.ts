import path from "node:path";
import ts from "typescript";

export interface DeadCodeFinding {
  file: string;
  line: number;
  name: string;
}

export interface DeadCodeReport {
  files: number;
  declarations: number;
  unreachable: DeadCodeFinding[];
  testOnly: DeadCodeFinding[];
  unusedMembers: DeadCodeFinding[];
  testOnlyMembers: DeadCodeFinding[];
  needlessExports: DeadCodeFinding[];
  unloadedFiles: string[];
  unusedCatchBindings: DeadCodeFinding[];
  unusedDependencies: DeadCodeFinding[];
}

interface DeadCodeOptions {
  packages?: readonly string[];
  entries: readonly string[];
  isTest: (file: string) => boolean;
  isTestEntry: (file: string) => boolean;
}

const DEPENDENCY_TYPE = /(Deps|Dependencies|Context|Ports|Services)$/;

interface MemberAccess {
  type: ts.Type | null;
  fromTest: boolean;
}

function declaredNames(statement: ts.Statement): ts.Node[] {
  if (ts.isVariableStatement(statement)) return [...statement.declarationList.declarations];
  if (ts.isExportAssignment(statement)) return ts.isIdentifier(statement.expression) ? [] : [statement];
  if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement)
    || ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement)) return [statement];
  return [];
}

function dependencyMembers(node: ts.Node): ts.TypeElement[] {
  if (ts.isInterfaceDeclaration(node)) return DEPENDENCY_TYPE.test(node.name.text) ? [...node.members] : [];
  if (ts.isTypeAliasDeclaration(node)) return DEPENDENCY_TYPE.test(node.name.text) ? dependencyMembers(node.type) : [];
  if (ts.isTypeLiteralNode(node)) return [...node.members];
  return ts.isIntersectionTypeNode(node) ? node.types.flatMap(dependencyMembers) : [];
}

function requiresTrue(node: ts.Node): boolean {
  if (!ts.isTypeAliasDeclaration(node) || node.typeParameters?.length !== 1) return false;
  const constraint = node.typeParameters[0]?.constraint;
  return constraint !== undefined && ts.isLiteralTypeNode(constraint) && constraint.literal.kind === ts.SyntaxKind.TrueKeyword;
}

function runsOnLoad(statement: ts.Statement): boolean {
  return !ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement) && !ts.isModuleDeclaration(statement)
    && declaredNames(statement).length === 0 && !ts.isExportAssignment(statement);
}

function runsInitializer(node: ts.Node): boolean {
  if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isFunctionLike(node)) return false;
  if (ts.isPropertyDeclaration(node) && !(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static)) return false;
  if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node) || ts.isAwaitExpression(node)) return true;
  return ts.forEachChild(node, runsInitializer) === true;
}

function names(parent: ts.Node, child: ts.Node): boolean {
  return "name" in parent && parent.name === child;
}

function nameOf(node: ts.Node): string {
  if (ts.isExportAssignment(node)) return "default";
  let name: ts.Identifier | null = null;
  ts.forEachChild(node, child => { if (!name && ts.isIdentifier(child) && names(node, child)) name = child; });
  return name ? ts.idText(name) : node.getText().slice(0, 60);
}

function contains(outer: ts.Node, inner: ts.Node): boolean {
  return outer.getSourceFile() === inner.getSourceFile() && outer.pos <= inner.pos && inner.end <= outer.end;
}

function isModuleFace(node: ts.ObjectLiteralExpression): boolean {
  const parent = ts.isCallExpression(node.parent) ? node.parent.parent : node.parent;
  if (ts.isExportAssignment(parent)) return true;
  return ts.isVariableDeclaration(parent) && ts.isVariableStatement(parent.parent.parent) && ts.isSourceFile(parent.parent.parent.parent)
    && ts.isCallExpression(node.parent) && node.parent.expression.getText() === "Object.freeze";
}

function isFactoryResult(node: ts.ObjectLiteralExpression): boolean {
  const parent = node.parent;
  return ts.isReturnStatement(parent) || ts.isExportAssignment(parent)
    || (ts.isParenthesizedExpression(parent) && ts.isArrowFunction(parent.parent))
    || (ts.isCallExpression(parent) && parent.expression.getText() === "Object.freeze");
}

function programFor(root: string): ts.Program {
  const configPath = path.join(root, "tsconfig.json");
  const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: diagnostic => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")); }
  });
  if (!parsed) throw new Error(`Configuratia TypeScript nu poate fi citita: ${configPath}`);
  return ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true });
}

export function analyzeDeadCode(root: string, options: DeadCodeOptions): DeadCodeReport {
  const program = programFor(root);
  const checker = program.getTypeChecker();
  const relative = (file: string): string => path.relative(root, file).split(path.sep).join("/");
  const sources = program.getSourceFiles().filter(source => !source.isDeclarationFile && !relative(source.fileName).startsWith(".."));
  const byPath = new Map(sources.map(source => [relative(source.fileName), source]));
  const owners = new Map<ts.Node, ts.SourceFile>();
  for (const source of sources) for (const statement of source.statements) for (const node of declaredNames(statement)) owners.set(node, source);

  const topLevelOf = (declaration: ts.Node): ts.Node | null => {
    for (let node: ts.Node | undefined = declaration; node; node = node.parent) if (owners.has(node)) return node;
    return null;
  };
  const resolved = (symbol: ts.Symbol | undefined): ts.Symbol | undefined =>
    symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
  const symbolsAt = (node: ts.Identifier): (ts.Symbol | undefined)[] => {
    const parent = node.parent;
    if (ts.isShorthandPropertyAssignment(parent)) return [checker.getShorthandAssignmentValueSymbol(parent)];
    if (ts.isBindingElement(parent) && (parent.propertyName === node || (parent.name === node && !parent.propertyName)) && ts.isObjectBindingPattern(parent.parent)) {
      return [checker.getTypeAtLocation(parent.parent).getProperty(node.text), checker.getSymbolAtLocation(node)];
    }
    return [checker.getSymbolAtLocation(node)];
  };

  const usedDeclarations = new Map<ts.Node, boolean>();
  const accesses = new Map<string, MemberAccess[]>();
  const importedNames = new Map<ts.SourceFile, Set<string>>();
  const importers = new Set<ts.Node>();
  const edges = new Map<ts.Node, Set<ts.Node>>();
  const testEdges = new Map<ts.Node, Set<ts.Node>>();
  const loadEdges = new Map<ts.SourceFile, Set<ts.Node>>();
  const fileEdges = new Map<ts.SourceFile, Set<ts.SourceFile>>();
  const members: ts.ObjectLiteralElementLike[] = [];
  const faces = new Map<ts.ObjectLiteralElementLike, { owner: ts.Node; targets: Set<ts.Node> }>();
  const references = new Map<ts.Node, ts.Node[]>();
  const catchBindings: DeadCodeFinding[] = [];
  const passedOn = new Map<ts.Node, Set<ts.Node>>();
  const passAs = (given: ts.Expression, wanted: ts.Type | undefined): void => {
    if (!wanted) return;
    for (const property of checker.getTypeAtLocation(given).getProperties()) {
      const receivers = checker.getNonNullableType(wanted).getProperty(property.name)?.declarations ?? [];
      for (const declaration of property.declarations ?? []) {
        if (!ts.isTypeElement(declaration)) continue;
        const known = passedOn.get(declaration) ?? new Set<ts.Node>();
        for (const receiver of receivers) if (receiver !== declaration) known.add(receiver);
        passedOn.set(declaration, known);
      }
    }
  };
  const finding = (node: ts.Node, name = nameOf(node)): DeadCodeFinding => {
    const source = node.getSourceFile();
    return { file: relative(source.fileName), line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, name };
  };
  const recordAccess = (name: string, node: ts.Node, owner: ts.Type, fromTest: boolean): void => {
    const property = checker.getNonNullableType(owner).getProperty(name);
    const type = property ? checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(property, node)) : null;
    const known = accesses.get(name);
    if (known) known.push({ type, fromTest });
    else accesses.set(name, [{ type, fromTest }]);
  };

  const literalNames = (type: ts.Type): string[] =>
    (type.isUnion() ? type.types : [type]).flatMap(part => part.isStringLiteral() ? [part.value] : []);

  const fileOfSpecifier = (specifier: ts.Node): ts.SourceFile | null => {
    const declaration = checker.getSymbolAtLocation(specifier)?.declarations?.[0];
    return declaration && ts.isSourceFile(declaration) && byPath.has(relative(declaration.fileName)) ? declaration : null;
  };

  const recordImport = (target: ts.SourceFile, name: string): void => {
    const known = importedNames.get(target) ?? new Set<string>();
    known.add(name);
    importedNames.set(target, known);
  };
  const recordImports = (node: ts.ImportDeclaration | ts.ExportDeclaration, target: ts.SourceFile): void => {
    const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
    if (ts.isImportDeclaration(node) && node.importClause?.name) recordImport(target, "default");
    if (bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))) {
      for (const element of bindings.elements) recordImport(target, (element.propertyName ?? element.name).text);
    }
  };

  const recordReExports = (symbol: ts.Symbol | undefined): void => {
    for (let step = symbol; step && (step.flags & ts.SymbolFlags.Alias) !== 0; step = checker.getImmediateAliasedSymbol(step)) {
      for (const declaration of step.declarations ?? []) if (ts.isExportSpecifier(declaration)) recordImport(declaration.getSourceFile(), step.name);
    }
  };

  for (const source of sources) {
    const loads = new Set<ts.Node>();
    const files = new Set<ts.SourceFile>();
    const fromTest = options.isTest(relative(source.fileName));
    loadEdges.set(source, loads);
    fileEdges.set(source, files);
    const recordUse = (found: ts.Symbol | undefined, node: ts.Node, targets: Set<ts.Node>, self: ts.Node | null): void => {
      recordReExports(found);
      for (const declaration of resolved(found)?.declarations ?? []) {
        const known = references.get(declaration);
        if (known) known.push(node);
        else references.set(declaration, [node]);
        usedDeclarations.set(declaration, fromTest && usedDeclarations.get(declaration) !== false);
        const top = topLevelOf(declaration);
        if (!top || top === self) continue;
        targets.add(top);
        if (owners.get(top) !== source) importers.add(top);
      }
    };
    const visit = (node: ts.Node, given: Set<ts.Node>, self: ts.Node | null): void => {
      const owner = topLevelOf(node);
      const isFaceMember = !fromTest && owner !== null && ts.isObjectLiteralElementLike(node) && ts.isObjectLiteralExpression(node.parent)
        && node.name !== undefined && isModuleFace(node.parent);
      const targets = isFaceMember ? new Set<ts.Node>() : given;
      if (isFaceMember) faces.set(node, { owner, targets });
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const target = node.moduleSpecifier ? fileOfSpecifier(node.moduleSpecifier) : null;
        if (target) {
          files.add(target);
          recordImports(node, target);
        }
        return;
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0]) {
        const target = fileOfSpecifier(node.arguments[0]);
        if (target) files.add(target);
      }
      if (!fromTest && ts.isSpreadAssignment(node)) passAs(node.expression, checker.getContextualType(node.parent));
      if (!fromTest && ts.isExpression(node) && (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node))) {
        const holder = node.parent;
        if ((ts.isCallExpression(holder) && holder.arguments.includes(node)) || ts.isReturnStatement(holder) || ts.isPropertyAssignment(holder)) {
          passAs(node, checker.getContextualType(node));
        }
      }
      if (ts.isCatchClause(node) && node.variableDeclaration && ts.isIdentifier(node.variableDeclaration.name)) {
        const name = node.variableDeclaration.name.text;
        let read = false;
        const look = (inner: ts.Node): void => {
          if (ts.isIdentifier(inner) && inner.text === name) read = true;
          ts.forEachChild(inner, look);
        };
        look(node.block);
        if (!read) catchBindings.push(finding(node, name));
      }
      if (!fromTest && ts.isObjectLiteralExpression(node) && isFactoryResult(node)) {
        members.push(...node.properties.filter(property => property.name && ts.isIdentifier(property.name)
          && checker.getTypeAtLocation(property.name).getCallSignatures().length > 0));
      }
      if (ts.isIndexedAccessTypeNode(node) && ts.isLiteralTypeNode(node.indexType) && ts.isStringLiteral(node.indexType.literal)) {
        recordReExports(checker.getTypeAtLocation(node.objectType).getProperty(node.indexType.literal.text));
      }
      if (ts.isElementAccessExpression(node)) {
        const accessed = checker.getTypeAtLocation(node.expression);
        for (const name of literalNames(checker.getTypeAtLocation(node.argumentExpression))) {
          recordAccess(name, node.argumentExpression, accessed, fromTest);
          recordUse(checker.getNonNullableType(accessed).getProperty(name), node.argumentExpression, targets, self);
        }
      }
      if (ts.isIdentifier(node)) {
        const parent = node.parent;
        const declares = names(parent, node) && !ts.isShorthandPropertyAssignment(parent) && !ts.isBindingElement(parent)
          && !ts.isPropertyAccessExpression(parent);
        if (!declares) {
          if (ts.isPropertyAccessExpression(parent) && parent.name === node) recordAccess(node.text, node, checker.getTypeAtLocation(parent.expression), fromTest);
          if (ts.isBindingElement(parent) && ts.isObjectBindingPattern(parent.parent) && (parent.propertyName === node || !parent.propertyName)) {
            recordAccess(node.text, node, checker.getTypeAtLocation(parent.parent), fromTest);
          }
          for (const found of symbolsAt(node)) recordUse(found, node, targets, self);
        }
      }
      ts.forEachChild(node, child => visit(child, targets, self));
    };
    for (const statement of source.statements) {
      const declared = declaredNames(statement);
      if (declared.length === 0) {
        visit(statement, runsOnLoad(statement) ? loads : new Set(), null);
        continue;
      }
      for (const node of declared) {
        const targets = new Set<ts.Node>();
        edges.set(node, targets);
        visit(node, targets, node);
        if (runsInitializer(node)) for (const target of targets) loads.add(target);
      }
    }
  }

  const isGeneric = (type: ts.Type): boolean => type.getCallSignatures().some(signature => (signature.getTypeParameters() ?? []).length > 0);
  const takesOpenType = (type: ts.Type): boolean => type.getCallSignatures().some(signature =>
    signature.getParameters().some(parameter => (checker.getTypeOfSymbol(parameter).flags & ts.TypeFlags.Instantiable) !== 0));
  const insideGeneric = (node: ts.Node): boolean => {
    for (let current: ts.Node | undefined = node; current; current = current.parent) {
      if (ts.isFunctionLike(current) && current.typeParameters?.length) return true;
    }
    return false;
  };
  const memberIsUsed = (member: ts.ObjectLiteralElementLike, counts: (fromTest: boolean) => boolean): boolean => {
    const direct = usedDeclarations.get(member);
    if (direct !== undefined && counts(direct)) return true;
    const type = checker.getTypeAtLocation(member.name ?? member);
    return (accesses.get(nameOf(member)) ?? []).some(access => counts(access.fromTest)
      && (access.type === null || isGeneric(access.type) || takesOpenType(type) || insideGeneric(member) || checker.isTypeAssignableTo(type, access.type)));
  };
  for (const [member, { owner, targets }] of faces) {
    const reached = memberIsUsed(member, () => true);
    if (!reached) continue;
    const viaProduction = memberIsUsed(member, fromTest => !fromTest);
    const kept = viaProduction ? edges : testEdges;
    kept.set(owner, new Set([...kept.get(owner) ?? [], ...targets]));
  }
  const dependencyIsRead = (member: ts.Node): boolean => {
    const seen = new Set<ts.Node>();
    const pending = [member];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (seen.has(node)) continue;
      seen.add(node);
      if (usedDeclarations.get(node) === false) return true;
      pending.push(...passedOn.get(node) ?? []);
    }
    return false;
  };
  const livesInside = (member: ts.ObjectLiteralElementLike): boolean => {
    const value = ts.isPropertyAssignment(member) ? member.initializer : ts.isShorthandPropertyAssignment(member) ? member.name : null;
    if (!value || !ts.isIdentifier(value)) return false;
    const symbol = ts.isShorthandPropertyAssignment(member) ? checker.getShorthandAssignmentValueSymbol(member) : checker.getSymbolAtLocation(value);
    const declared = resolved(symbol)?.declarations ?? [];
    return declared.some(declaration => (references.get(declaration) ?? []).some(node => node !== value
      && !options.isTest(relative(node.getSourceFile().fileName)) && !contains(declaration, node)));
  };

  const reach = (entries: readonly ts.SourceFile[], extra: ReadonlyMap<ts.Node, ReadonlySet<ts.Node>>): { nodes: Set<ts.Node>; files: Set<ts.SourceFile> } => {
    const files = new Set<ts.SourceFile>();
    const nodes = new Set<ts.Node>();
    const pendingFiles = [...entries];
    for (let file = pendingFiles.pop(); file; file = pendingFiles.pop()) {
      if (files.has(file)) continue;
      files.add(file);
      pendingFiles.push(...fileEdges.get(file) ?? []);
    }
    const pending = [...files].flatMap(file => [...loadEdges.get(file) ?? []]);
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (nodes.has(node)) continue;
      nodes.add(node);
      pending.push(...edges.get(node) ?? [], ...extra.get(node) ?? []);
    }
    return { nodes, files };
  };

  const entryFiles = options.entries.map(entry => {
    const source = byPath.get(entry);
    if (!source) throw new Error(`Intrarea ${entry} nu exista`);
    return source;
  });
  const production = reach(entryFiles, new Map());
  const proofs = new Set([...owners.keys()].filter(node => ts.isTypeAliasDeclaration(node) && ts.isTypeReferenceNode(node.type)
    && ts.isIdentifier(node.type.typeName) && (resolved(checker.getSymbolAtLocation(node.type.typeName))?.declarations ?? []).some(requiresTrue)));
  const everything = reach([...entryFiles, ...sources.filter(source => options.isTestEntry(relative(source.fileName)))], testEdges);
  const declarations = [...owners.keys()];
  const needlessExports = sources.flatMap(source => {
    if (options.packages?.includes(relative(source.fileName))) return [];
    const moduleSymbol = checker.getSymbolAtLocation(source);
    if (!moduleSymbol) return [];
    const wanted = importedNames.get(source) ?? new Set<string>();
    return [...moduleSymbol.exports?.values() ?? []].flatMap(symbol => {
      if (symbol.name === "__export" || wanted.has(symbol.name)) return [];
      const declared = (resolved(symbol)?.declarations ?? []).map(topLevelOf);
      if (declared.some(node => node !== null && (proofs.has(node) || (importers.has(node) && node.getSourceFile() === source)))) return [];
      const place = symbol.declarations?.[0];
      return place ? [finding(place, symbol.name)] : [];
    });
  });
  for (const pending = [...proofs]; pending.length > 0;) {
    const node = pending.pop();
    if (!node || (production.nodes.has(node) && everything.nodes.has(node))) continue;
    everything.nodes.add(node);
    production.nodes.add(node);
    pending.push(...edges.get(node) ?? []);
  }

  return {
    files: sources.length,
    declarations: declarations.length,
    unreachable: declarations.filter(node => !everything.nodes.has(node)).map(node => finding(node)),
    testOnly: declarations.filter(node => everything.nodes.has(node) && !production.nodes.has(node) && !options.isTest(relative(node.getSourceFile().fileName))).map(node => finding(node)),
    unusedMembers: members.filter(member => !memberIsUsed(member, () => true)).map(member => finding(member)),
    testOnlyMembers: members.filter(member => memberIsUsed(member, () => true) && !memberIsUsed(member, fromTest => !fromTest) && !livesInside(member)).map(member => finding(member)),
    needlessExports,
    unloadedFiles: sources.filter(source => !everything.files.has(source)).map(source => relative(source.fileName)),
    unusedCatchBindings: catchBindings,
    unusedDependencies: [...owners.keys()].filter(node => !options.isTest(relative(node.getSourceFile().fileName)))
      .flatMap(node => dependencyMembers(node).filter(member => !dependencyIsRead(member)).map(member => finding(member, `${nameOf(node)}.${nameOf(member)}`)))
  };
}
