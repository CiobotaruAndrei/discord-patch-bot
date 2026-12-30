import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const DOCUMENTS = ["README.md", "OPERATIONS.md", "docs/architecture/CONTEXT_REPO_CLEAN.md", "docs/architecture/FUNCTION_MAP_CLEAN.md"];
const NOT_WRITTEN_BY_US = new Set([".git", "node_modules", "dist", "target", "coverage", "fixtures"]);
const CODE_FILE = /\.(?:ts|rs|js|cjs|mjs|json|ya?ml|toml|sh)$/;
const NAMED_FILE = /^[\w./-]+\.(?:ts|rs|js|cjs|mjs)$/;
const NAMED_SYMBOL = /^[A-Za-z]\w*(?:\(\))?$/;
const LOOKS_LIKE_CODE = /[a-z][A-Z]|_/;

const DEFINED_ELSEWHERE = new Map([
  ["discord.js", "biblioteca"],
  ["index.d.ts", "generat de napi build"],
  ["ShardingManager", "clasa din discord.js"],
  ["BINDGEN_EXTRA_CLANG_ARGS", "variabila citita de bindgen"],
  ["FILE_HEAD", "nume din formatul RAR"],
  ["kHeader", "nume din formatul 7z"],
  ["kEncodedHeader", "nume din formatul 7z"],
  ["notificationHistory", "colectie veche, ramasa in baze existente"],
  ["notificationDeadLetterReplay", "colectie veche, ramasa in baze existente"]
]);

function filesUnder(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    if (NOT_WRITTEN_BY_US.has(entry.name)) return [];
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return filesUnder(full);
    return CODE_FILE.test(entry.name) ? [full] : [];
  });
}

interface KnownCode {
  paths: readonly string[];
  names: ReadonlySet<string>;
}

function knownCode(): KnownCode {
  const files = filesUnder(REPO_ROOT).filter(file => path.basename(file) !== "documentedCodeExists.test.ts" && path.basename(file) !== "package-lock.json");
  const names = new Set(files.map(file => path.basename(file).split(".")[0]));
  for (const file of files) for (const name of fs.readFileSync(file, "utf8").match(/[A-Za-z_]\w*/g) ?? []) names.add(name);
  return { paths: files.map(file => `/${path.relative(REPO_ROOT, file).replaceAll("\\", "/")}`), names };
}

function fileExists(name: string, { paths }: KnownCode): boolean {
  const wanted = `/${name.replace(/^(?:\.\.?\/)+/, "")}`;
  return [wanted, wanted.replace(/\.js$/, ".ts")].some(candidate => paths.some(file => file.endsWith(candidate)));
}

function missingFrom(text: string, code: KnownCode): string[] {
  const missing = [...text.matchAll(/`([^`\n]+)`/g)].map(match => match[1]).filter(named => {
    if (DEFINED_ELSEWHERE.has(named)) return false;
    if (NAMED_FILE.test(named)) return !fileExists(named, code);
    return NAMED_SYMBOL.test(named) && LOOKS_LIKE_CODE.test(named) && !code.names.has(named.replace("()", ""));
  });
  return [...new Set(missing)];
}

test("fisierele si functiile numite in documentatie exista in cod", () => {
  const code = knownCode();
  const missing = DOCUMENTS.flatMap(document =>
    missingFrom(fs.readFileSync(path.join(REPO_ROOT, document), "utf8"), code).map(name => `${document}: ${name}`));
  assert.deepEqual(missing, [], "documentatia descrie codul de acum: numele se corecteaza sau propozitia se sterge");
});

test("un fisier mutat, sters sau o functie redenumita sunt gasite, iar textul obisnuit nu", () => {
  const code: KnownCode = { paths: ["/src/features/dlc/dlcSourceService.ts"], names: new Set(["fetchGameDlcs"]) };
  const text = "`dlcSourceService.ts` si `features/dlc/dlcSourceService.js` au `fetchGameDlcs()`; `compact` si `discord.js` sunt altceva.";
  assert.deepEqual(missingFrom(text, code), []);
  assert.deepEqual(
    missingFrom("`sources/dlcSourceService.ts`, `stersDeMult.ts`, `functieVeche()`, `CONSTANTA_VECHE`", code),
    ["sources/dlcSourceService.ts", "stersDeMult.ts", "functieVeche()", "CONSTANTA_VECHE"]
  );
});
