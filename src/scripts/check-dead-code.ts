import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { jsonRecord, recordOf } from "../shared/unknownValues.js";
import { analyzeDeadCode } from "./deadCodeAnalysis.js";

import type { DeadCodeFinding, DeadCodeReport } from "./deadCodeAnalysis.js";

const APP_ENTRIES = ["app/main.ts", "app/web.ts", "app/worker.ts"] as const;
const REPLACED_PACKAGES = ["vendor/domutils-compat/index.ts"] as const;
const TEST_API_FILE = path.join("scripts", "dead-code-test-api.json");
const SCRIPT_REFERENCE = /scripts\/([A-Za-z][\w-]*)\.(?:js|ts)\b/g;
const TEST_PROGRAM = /\bnode dist\/(test\/[\w/-]+)\.js(?=["\s])/g;

const FORBIDDEN = {
  unreachable: "nu e folosit nicaieri",
  unusedMembers: "metoda intoarsa, dar neapelata de nimeni",
  needlessExports: "export pe care nu il importa niciun fisier",
  unusedCatchBindings: "eroare prinsa si necitita",
  unusedDependencies: "dependinta ceruta, dar necitita de nimeni"
} as const satisfies Partial<Record<keyof DeadCodeReport, string>>;

type TestApi = ReadonlyMap<string, string>;

export function parseTestApi(text: string): TestApi {
  return new Map(Object.entries(jsonRecord(text)).flatMap(([file, names]) =>
    Object.entries(recordOf(names)).map(([name, reason]): [string, string] => {
      if (typeof reason !== "string" || reason.trim() === "") throw new Error(`${file} ${name}: lipseste motivul pentru care testele au nevoie de el`);
      return [`${file} ${name}`, reason];
    })));
}

export function referencedScripts(texts: Readonly<Record<string, string>>): string[] {
  const found = new Set<string>();
  for (const [owner, text] of Object.entries(texts)) {
    for (const [, name = ""] of text.matchAll(SCRIPT_REFERENCE)) {
      const script = `scripts/${name}.ts`;
      if (script !== owner) found.add(script);
    }
  }
  return [...found].sort();
}

export function testProgramsIn(packageText: string): string[] {
  return [...new Set([...packageText.matchAll(TEST_PROGRAM)].map(([, name = ""]) => `${name}.ts`))].sort();
}

function describe(finding: DeadCodeFinding, label: string): string {
  return `${finding.file}:${finding.line}  ${finding.name}  [${label}]`;
}

export function deadCodeProblems(report: DeadCodeReport, testApi: TestApi): string[] {
  const testOnly = [...report.testOnly, ...report.testOnlyMembers];
  const live = new Set(testOnly.map(finding => `${finding.file} ${finding.name}`));
  return [
    ...report.unloadedFiles.map(file => `${file}  [fisier pe care nu il incarca nimeni]`),
    ...report.unreachable.map(finding => describe(finding, FORBIDDEN.unreachable)),
    ...report.unusedMembers.map(finding => describe(finding, FORBIDDEN.unusedMembers)),
    ...report.needlessExports.map(finding => describe(finding, FORBIDDEN.needlessExports)),
    ...report.unusedCatchBindings.map(finding => describe(finding, FORBIDDEN.unusedCatchBindings)),
    ...report.unusedDependencies.map(finding => describe(finding, FORBIDDEN.unusedDependencies)),
    ...testOnly.filter(finding => !testApi.has(`${finding.file} ${finding.name}`)).map(finding => describe(finding, "folosit doar de teste")),
    ...[...testApi.keys()].filter(key => !live.has(key)).map(key => `${key}  [declarat in ${TEST_API_FILE.replaceAll("\\", "/")}, dar nu mai e folosit doar de teste]`)
  ];
}

function filesUnder(directory: string, extension: string): string[] {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter(name => name.endsWith(extension))
    .map(name => path.join(directory, name));
}

function scriptEntries(root: string): string[] {
  const repository = path.dirname(root);
  const sources = [
    path.join(root, "package.json"),
    path.join(repository, "Dockerfile"),
    ...filesUnder(path.join(repository, ".github"), ".yml"),
    ...filesUnder(path.join(root, "scripts"), ".ts")
  ];
  const texts = Object.fromEntries(sources
    .filter(file => fs.existsSync(file))
    .map(file => [path.relative(root, file).replaceAll("\\", "/"), fs.readFileSync(file, "utf8")]));
  return referencedScripts(texts).filter(script => fs.existsSync(path.join(root, script)));
}

function main(): void {
  const root = process.cwd();
  const isTest = (file: string): boolean => file.startsWith("test/");
  const testPrograms = new Set(testProgramsIn(fs.readFileSync(path.join(root, "package.json"), "utf8")));
  const report = analyzeDeadCode(root, {
    packages: REPLACED_PACKAGES,
    entries: [...APP_ENTRIES, ...REPLACED_PACKAGES, ...scriptEntries(root)],
    isTest,
    isTestEntry: file => isTest(file) && (file.endsWith(".test.ts") || testPrograms.has(file))
  });
  const problems = deadCodeProblems(report, parseTestApi(fs.readFileSync(path.join(root, TEST_API_FILE), "utf8")));
  if (problems.length > 0) {
    console.error(`Cod mort (${problems.length}):\n${problems.map(problem => `  ${problem}`).join("\n")}`);
    console.error(`Sterge ce nu e folosit. O portita ceruta de teste se declara, cu motiv, in ${TEST_API_FILE.replaceAll("\\", "/")}.`);
    process.exitCode = 1;
    return;
  }
  console.log(`Fara cod mort: ${report.declarations} declaratii in ${report.files} fisiere.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
