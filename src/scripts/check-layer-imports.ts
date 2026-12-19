import ts from "typescript";
import { pathToFileURL as __pathToFileURL } from "node:url";
import * as fs from "node:fs";
import * as path from "node:path";
import { isOneOf } from "../shared/unknownValues.js";
"use strict";

export type Layer = "app" | "features" | "domain" | "infra" | "sources" | "shared" | "config" | "native";

export interface ModuleImport {
  from: string;
  to: string;
  typeOnly: boolean;
}

export interface LayerViolation {
  rule: string;
  from: string;
  to: string;
}

export interface LayerReport {
  violations: LayerViolation[];
  cycles: string[][];
  moduleCount: number;
  pass: boolean;
}

const RUNTIME_LAYERS: readonly Layer[] = ["app", "features", "domain", "infra", "sources", "shared", "config", "native"];

const FORBIDDEN_LAYER_EDGES: ReadonlyArray<{ from: Layer; to: Layer; rule: string }> = [
  {
    from: "infra", to: "app",
    rule: "infra nu depinde de app (compositia se face in bootstrap, nu invers)"
  },
  {
    from: "sources", to: "app",
    rule: "sources nu depinde de composition root (review nou, Major #8)"
  },
  {
    from: "features", to: "app",
    rule: "features nu depind de composition root: instantele Redis/sources/mongo se injecteaza din bootstrap (review nou, Mare #1)"
  },
  { from: "domain", to: "app", rule: "domain e pur: fara dependinte spre app" },
  { from: "domain", to: "features", rule: "domain e pur: fara dependinte spre features" },
  { from: "domain", to: "infra", rule: "domain e pur: fara dependinte spre infra" },
  { from: "domain", to: "sources", rule: "domain e pur: fara dependinte spre sources" },
  { from: "shared", to: "app", rule: "shared e frunza: fara dependinte spre app" },
  { from: "shared", to: "features", rule: "shared e frunza: fara dependinte spre features" },
  { from: "shared", to: "infra", rule: "shared e frunza: fara dependinte spre infra" },
  { from: "shared", to: "sources", rule: "shared e frunza: fara dependinte spre sources" },
  { from: "shared", to: "domain", rule: "shared e frunza: fara dependinte spre domain" },
  { from: "config", to: "app", rule: "config e strat de baza: fara dependinte spre app" },
  { from: "config", to: "features", rule: "config e strat de baza: fara dependinte spre features" },
  { from: "config", to: "infra", rule: "config e strat de baza: fara dependinte spre infra" },
  { from: "config", to: "sources", rule: "config e strat de baza: fara dependinte spre sources" },
  { from: "config", to: "domain", rule: "config e strat de baza: fara dependinte spre domain" },
  { from: "config", to: "native", rule: "config e strat de baza: fara dependinte spre native" },
  { from: "native", to: "app", rule: "native e bridge izolat: fara dependinte spre app" },
  { from: "native", to: "infra", rule: "native e bridge izolat: fara dependinte spre infra" },
  { from: "native", to: "domain", rule: "native e bridge izolat: fara dependinte spre domain" }
];


export function toPosix(relPath: string): string {
  return relPath.split(path.sep).join("/");
}

export function layerOf(modulePath: string): Layer | null {
  const first = modulePath.split("/")[0];
  return isOneOf(RUNTIME_LAYERS, first) ? first : null;
}

export function resolveRelativeImport(fromModule: string, specifier: string): string | null {
  const withTs = specifier.endsWith(".js") ? `${specifier.slice(0, -3)}.ts` : specifier;
  const resolved = toPosix(path.normalize(path.join(path.dirname(fromModule), withTs)));
  return resolved.endsWith(".ts") ? resolved : null;
}

export function extractImports(modulePath: string, source: string): ModuleImport[] {
  const imports: ModuleImport[] = [];
  const seen = new Set<string>();
  const push = (specifier: string, typeOnly: boolean): void => {
    const target = resolveRelativeImport(modulePath, specifier);
    if (!target) return;
    const key = `${target}|${typeOnly}`;
    if (seen.has(key)) return;
    seen.add(key);
    imports.push({ from: modulePath, to: target, typeOnly });
  };

  const file = ts.createSourceFile(modulePath, source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      push(node.moduleSpecifier.text, node.importClause?.isTypeOnly === true);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      push(node.moduleSpecifier.text, node.isTypeOnly);
    } else if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length > 0
      && ts.isStringLiteral(node.arguments[0])
    ) {
      push(node.arguments[0].text, false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      push(node.argument.literal.text, true);
    }
    ts.forEachChild(node, visit);
  };

  visit(file);
  return imports;
}

function collectModuleFiles(root: string): string[] {
  const files: string[] = [];
  for (const layer of RUNTIME_LAYERS) {
    const layerDir = path.join(root, layer);
    if (!fs.existsSync(layerDir)) continue;
    const stack = [layerDir];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current) continue;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
          continue;
        }
        if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
          files.push(toPosix(path.relative(root, full)));
        }
      }
    }
  }
  return files.sort();
}

export function findLayerViolations(imports: readonly ModuleImport[]): LayerViolation[] {
  const violations: LayerViolation[] = [];
  for (const moduleImport of imports) {
    const fromLayer = layerOf(moduleImport.from);
    const toLayer = layerOf(moduleImport.to);
    if (!fromLayer || !toLayer) continue;
    for (const edge of FORBIDDEN_LAYER_EDGES) {
      if (fromLayer !== edge.from || toLayer !== edge.to) continue;
      violations.push({ rule: edge.rule, from: moduleImport.from, to: moduleImport.to });
    }
    if (
      fromLayer === "features"
      && !moduleImport.typeOnly
      && moduleImport.to.startsWith("infra/mongo/")
    ) {
      violations.push({
        rule: "features acceseaza Mongo doar prin repositories/DI, nu prin importuri de valori din infra/mongo (importurile de tip raman permise)",
        from: moduleImport.from,
        to: moduleImport.to
      });
    }
    if (
      fromLayer === "native"
      && !moduleImport.typeOnly
      && (toLayer === "features" || toLayer === "sources" || toLayer === "config")
    ) {
      violations.push({
        rule: "native nu face importuri de valori din features/sources/config (doar importuri de tip permise)",
        from: moduleImport.from,
        to: moduleImport.to
      });
    }
  }
  return violations;
}

export function findImportCycles(imports: readonly ModuleImport[]): string[][] {
  const graph = new Map<string, string[]>();
  for (const moduleImport of imports) {
    if (moduleImport.typeOnly) continue;
    const targets = graph.get(moduleImport.from) ?? [];
    targets.push(moduleImport.to);
    graph.set(moduleImport.from, targets);
  }
  const cycles: string[][] = [];
  const seenCycleKeys = new Set<string>();
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const visit = (node: string): void => {
    const nodeState = state.get(node);
    if (nodeState === "done") return;
    if (nodeState === "visiting") {
      const start = stack.indexOf(node);
      if (start >= 0) {
        const cycle = stack.slice(start);
        const key = [...cycle].sort().join("->");
        if (!seenCycleKeys.has(key)) {
          seenCycleKeys.add(key);
          cycles.push([...cycle, node]);
        }
      }
      return;
    }
    state.set(node, "visiting");
    stack.push(node);
    for (const target of graph.get(node) ?? []) visit(target);
    stack.pop();
    state.set(node, "done");
  };
  for (const node of graph.keys()) visit(node);
  return cycles;
}

export function buildLayerReport(root: string): LayerReport {
  const files = collectModuleFiles(root);
  const imports: ModuleImport[] = [];
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    imports.push(...extractImports(file, source));
  }
  const violations = findLayerViolations(imports);
  const cycles = findImportCycles(imports);
  return { violations, cycles, moduleCount: files.length, pass: violations.length === 0 && cycles.length === 0 };
}

function main(): void {
  const report = buildLayerReport(process.cwd());
  for (const violation of report.violations) {
    console.error(`::error::[check-layer-imports] ${violation.from} -> ${violation.to}: ${violation.rule}`);
  }
  for (const cycle of report.cycles) {
    console.error(`::error::[check-layer-imports] ciclu de importuri runtime: ${cycle.join(" -> ")}`);
  }
  if (!report.pass) {
    console.error(`check-layer-imports: ${report.violations.length} incalcari de strat si ${report.cycles.length} cicluri pe ${report.moduleCount} module.`);
    process.exit(1);
  }
  console.log(`check-layer-imports OK: ${report.moduleCount} module respecta regulile de dependinte intre straturi (fara infra->app, sources->app, domain/shared impure, valori Mongo in features sau cicluri runtime).`);
}

if (process.argv[1] !== undefined && __pathToFileURL(process.argv[1]).href === import.meta.url) {
  main();
}
