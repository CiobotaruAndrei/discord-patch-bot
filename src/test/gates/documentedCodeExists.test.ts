import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { allStringLiterals, identifierNames, loadModulesUnder } from "./sourceStructureQueries.js";
import { firstPart } from "../../shared/firstPart.js";
import { itemAt } from "../itemAt.js";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const DOCUMENTS = ["README.md", "OPERATIONS.md", "docs/architecture/CONTEXT_REPO_CLEAN.md", "docs/architecture/FUNCTION_MAP_CLEAN.md"];
const NOT_WRITTEN_BY_US = new Set([".git", "node_modules", "dist", "target", "coverage", "fixtures"]);
const CODE_FILE = /\.(?:ts|rs|js|cjs|mjs|json|ya?ml|toml|sh)$/;
const TYPESCRIPT = /\.ts$/;
const TYPESCRIPT_FOLDERS = ["app", "config", "domain", "features", "infra", "native", "scripts", "shared", "sources", "test"];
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

const wordsOf = (text: string): readonly string[] => text.match(/[A-Za-z_]\w*/g) ?? [];

function knownCode(): KnownCode {
  const files = filesUnder(REPO_ROOT);
  const names = new Set(files.map(file => firstPart(path.basename(file), ".")));
  for (const file of files.filter(name => !TYPESCRIPT.test(name) && path.basename(name) !== "package-lock.json")) {
    for (const name of wordsOf(fs.readFileSync(file, "utf8"))) names.add(name);
  }
  for (const folder of TYPESCRIPT_FOLDERS) {
    for (const module of loadModulesUnder([folder], name => !name.includes("documentedCodeExists"))) {
      for (const name of identifierNames(module)) names.add(name);
      for (const text of allStringLiterals(module)) for (const name of wordsOf(text)) names.add(name);
    }
  }
  return { paths: files.map(file => `/${path.relative(REPO_ROOT, file).replaceAll("\\", "/")}`), names };
}

function fileExists(name: string, { paths }: KnownCode): boolean {
  const wanted = `/${name.replace(/^(?:\.\.?\/)+/, "")}`;
  return [wanted, wanted.replace(/\.js$/, ".ts")].some(candidate => paths.some(file => file.endsWith(candidate)));
}

function missingFrom(text: string, code: KnownCode): string[] {
  const missing = [...text.matchAll(/`([^`\n]+)`/g)].map(match => itemAt(match, 1)).filter(named => {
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
  const code: KnownCode = { paths: ["/src/native/core/src/url_identity.rs", "/src/sources/steam/steamDlcSource.ts"], names: new Set(["fetchGameDlcs"]) };
  const text = "`steamDlcSource.ts` si `sources/steam/steamDlcSource.js` au `fetchGameDlcs()`; `compact` si `discord.js` sunt altceva.";
  assert.deepEqual(missingFrom(text, code), []);
  assert.deepEqual(
    missingFrom("`sources/url_identity.rs`, `sters_de_mult.rs`, `functieVeche()`, `CONSTANTA_VECHE`", code),
    ["sources/url_identity.rs", "sters_de_mult.rs", "functieVeche()", "CONSTANTA_VECHE"]
  );
});
