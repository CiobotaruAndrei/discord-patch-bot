import test from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import path from "node:path";
import { itemAt } from "../itemAt.js";
import { describeValue } from "../../shared/plainValues.js";

const CARRIAGE_RETURN = String.fromCharCode(13);

const workflow = fs
  .readFileSync(path.join(process.cwd(), "..", ".github", "workflows", "ci.yml"), "utf8")
  .split(CARRIAGE_RETURN)
  .join("");

function jobNames(): string[] {
  return [...workflow.matchAll(/^ {2}([a-z][a-z0-9_-]*):$/gm)].map(match => itemAt(match, 1));
}

function jobBlock(name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `jobul ${name} exista`);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9_-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test("CI are un job rapid separat de jobul complet", () => {
  const names = jobNames();
  for (const name of ["gates", "native", "check", "ci"]) {
    assert.ok(names.includes(name), `jobul ${name} exista in workflow`);
  }
});

test("jobul rapid nu plateste pregatirea scumpa a jobului complet", () => {
  const gates = jobBlock("gates");
  for (const [fragment, why] of [
    ["apt-get", "instalarea librariilor C dureaza ~34s si nu e nevoie de ea pentru gate-uri"],
    ["rust-toolchain", "setup-ul Rust nu e nevoie: build:ts nu atinge crate-ul"],
    ["rust-cache", "restaurarea cache-ului Rust e cel mai scump pas al CI (~96s masurat)"],
    ["services:", "gate-urile nu au nevoie de MongoDB"],
    ["build:rust", "jobul rapid nu construieste addon-ul nativ"]
  ] as ReadonlyArray<readonly [string, string]>) {
    assert.ok(
      !gates.includes(fragment),
      `jobul rapid contine "${fragment}", deci nu mai e rapid: ${why}. Daca ajunge sa aiba nevoie de asta, ` +
        "inseamna ca verificarea mutata acolo nu e potrivita pentru jobul rapid"
    );
  }
  assert.ok(gates.includes("npm run build:ts"), "jobul rapid compileaza TypeScript");
  assert.ok(gates.includes("check:gates:prebuilt"), "jobul rapid ruleaza gate-urile structurale");
});

test("validarea Rust ruleaza in jobul ei, iar suita completa in jobul cu Mongo", () => {
  const native = jobBlock("native");
  for (const fragment of ["rust-toolchain", "rust-cache", "npm run check:native", "npm run build:rust"]) {
    assert.ok(native.includes(fragment), `jobul nativ pastreaza ${fragment}`);
  }
  assert.ok(!native.includes("services:"), "validarea Rust nu are nevoie de MongoDB");
  const check = jobBlock("check");
  for (const fragment of ["mongodb", "npm run test:prebuilt", "npm run benchmark:guard:prebuilt", "npm run test:e2e:prebuilt"]) {
    assert.ok(check.includes(fragment), `jobul complet pastreaza ${fragment}`);
  }
});

test("suita foloseste addon-ul din cache doar daca vine din aceleasi surse si chiar se incarca", () => {
  const native = jobBlock("native");
  const check = jobBlock("check");
  const key = /hashFiles\(([^)]*)\)/.exec(native.slice(native.indexOf("id: addon-key")))?.[1] ?? "";
  for (const input of ["src/native/**", "src/package.json", "src/package-lock.json", "native-apt-packages.txt"]) {
    assert.ok(key.includes(input), `cheia addon-ului contine ${input}; altfel suita ar testa un binar vechi`);
  }
  assert.ok(native.indexOf("id: addon-key") < native.indexOf("npm run check:native"),
    "cheia se calculeaza inainte de compilare, ca src/native/target sa nu intre in hash");
  assert.ok(!check.includes("restore-keys"), "o potrivire partiala ar aduce un addon din alte surse");
  assert.match(check, /if: steps\.addon\.outputs\.cache-hit != 'true'\n {8}run: npm run build:rust/,
    "la cache gol, jobul isi compileaza singur addon-ul");
  const loads = check.indexOf("isNativeAddonAvailable");
  assert.ok(loads > 0 && loads < check.indexOf("npm run test:prebuilt"),
    "un addon care nu se incarca pica jobul inainte de teste, nu trece tacut pe varianta TypeScript");
});

test("un addon din cache primeste bibliotecile de sistem care lipsesc de pe runner", () => {
  const check = jobBlock("check");
  const verify = check.indexOf("id: runtime-libs");
  assert.ok(verify > check.indexOf("id: addon\n") && verify < check.indexOf("*instaleaza-apt"),
    "bibliotecile se verifica dupa restaurarea addon-ului si inainte de instalarea pachetelor");
  assert.match(check.slice(verify), /cache-hit == 'true'[\s\S]*?ldd native\/\*\.node[\s\S]*?missing=true/);
  const native = jobBlock("native");
  for (const anchor of ["&restaureaza-apt", "&instaleaza-apt"]) {
    const step = native.slice(native.indexOf(anchor)).slice(0, 300);
    assert.match(step, /cache-hit != 'true' \|\| steps\.runtime-libs\.outputs\.missing == 'true'/,
      `${anchor}: addon-ul leaga dinamic libmspack, deci instalarea nu se sare cand biblioteca lipseste`);
  }
});

test("jobul nativ salveaza addon-ul doar dupa ce Rust a trecut", () => {
  const native = jobBlock("native");
  assert.ok(native.indexOf("npm run check:native") < native.indexOf("name: Salveaza addon-ul nativ"));
  const keys = [...workflow.matchAll(/key: \$\{\{ steps\.addon-key\.outputs\.key \}\}/g)];
  assert.equal(keys.length, 3, "verificarea, salvarea si restaurarea folosesc aceeasi cheie");
});

test("un singur check agregat decide rezultatul, si nu poate fi sarit tacut", () => {
  const ci = jobBlock("ci");
  assert.match(ci, /needs: \[gates, native, check\]/, "agregatorul depinde de toate joburile");
  assert.match(
    ci,
    /if: always\(\)/,
    "fara `if: always()`, un job dependent esuat ar face agregatorul `skipped`, iar protectia de branch " +
      "ar vedea o stare care nu e nici succes, nici esec"
  );
  assert.match(ci, /exit 1/, "agregatorul chiar esueaza cand un dependinte nu a reusit");
  for (const result of ["needs.gates.result", "needs.native.result", "needs.check.result"]) {
    assert.ok(ci.includes(result), `agregatorul citeste rezultatul lui ${describeValue(result.split(".")[1])}`);
  }
});
