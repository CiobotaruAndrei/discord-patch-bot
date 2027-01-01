import test from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import path from "node:path";

import { allStringLiterals, identifierNames, loadModulesUnder } from "./sourceStructureQueries.js";
import { itemAt } from "../itemAt.js";

const nativeSrc = path.join(process.cwd(), "native", "src");

const DOMAIN_MODULES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["inspection.rs", ["inspect_untrusted_content", "InspectionReportJs"]],
  ["magic.rs", ["inspect_magic", "MagicReportJs"]],
  ["yara.rs", ["scan_yara", "load_yara_rules", "yara_ruleset_info"]],
  ["urls.rs", ["analyze_url_host", "BrandIdentityJs"]],
  ["text.rs", ["clean_text", "stable_update_id", "deal_hash"]],
  ["ranking.rs", ["extract_and_rank_listing_candidates", "ListingAnchor"]]
];

function read(file: string): string {
  return fs.readFileSync(path.join(nativeSrc, file), "utf8");
}

test("fiecare domeniu N-API are modulul lui, cu functiile care il compun", () => {
  for (const [file, symbols] of DOMAIN_MODULES) {
    const source = read(file);
    const missing = symbols.filter(symbol => !source.includes(symbol));
    assert.deepEqual(missing, [], `${file} detine ${symbols.join(", ")}; lipsesc: ${missing.join(", ")}`);
  }
});

test("lib.rs ramane fatada: doar declara modulele si le reexporta", () => {
  const facade = read("lib.rs");
  assert.equal(
    facade.includes("#[napi"),
    false,
    "un `#[napi]` in lib.rs inseamna ca fisierul a inceput iar sa detina API, nu doar sa compuna"
  );
  const lines = facade.split("\n").map(line => line.trim()).filter(Boolean);
  const shape = lines.filter(line => !line.startsWith("mod ") && !line.startsWith("pub use "));
  assert.deepEqual(shape, [], "fatada nu are voie sa contina altceva decat `mod` si `pub use`: " + shape.join(" | "));
  for (const [file] of DOMAIN_MODULES) {
    const module = file.replace(".rs", "");
    assert.ok(facade.includes(`mod ${module};`), `fatada declara modulul ${module}`);
    assert.ok(facade.includes(`pub use ${module}::*;`), `fatada reexporta ${module}, ca suprafata addon-ului sa nu se schimbe`);
  }
});

test("niciun modul de domeniu nu creste inapoi cat fisierul din care a fost taiat", () => {
  const oversized: string[] = [];
  for (const [file] of DOMAIN_MODULES) {
    const lines = read(file).split("\n").length;
    if (lines > 200) oversized.push(`${file}: ${lines}`);
  }
  assert.deepEqual(
    oversized,
    [],
    "fisierul de dinainte avea 519 de linii cu 43 de exporturi N-API; un modul de domeniu care trece de 200 " +
      "de linii inseamna ca a inceput sa adune iar mai multe domenii: " + oversized.join(", ")
  );
});

const UNWIRED_CAPABILITIES: Readonly<Record<string, string>> = {};

const DECLARATION_ONLY = /nativeAddon\.ts$|\.d\.ts$/;

test("fiecare functie Rust expusa catre TypeScript are cineva care o apeleaza", () => {
  const exported = DOMAIN_MODULES.flatMap(([file]) =>
    [...read(file).matchAll(/#\[napi[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*pub (?:async )?fn (\w+)/g)]
      .map(match => itemAt(match, 1).replace(/_(\w)/g, (_whole, letter: string) => letter.toUpperCase())));
  assert.ok(exported.length >= 10, `extragerea exporturilor functioneaza (${exported.length} gasite)`);

  const callers = ["features", "infra", "native", "scripts", "shared", "sources", "app", "domain"]
    .flatMap(directory => loadModulesUnder([directory], file => !DECLARATION_ONLY.test(file)));
  const mentioned = new Set(callers.flatMap(query => [...identifierNames(query), ...allStringLiterals(query)]));
  const orphans = exported.filter(name => !mentioned.has(name)).sort();
  assert.deepEqual(
    orphans,
    Object.keys(UNWIRED_CAPABILITIES).sort(),
    "o functie expusa si neapelata se sterge; una pastrata intentionat se declara mai sus, cu motiv"
  );
});
