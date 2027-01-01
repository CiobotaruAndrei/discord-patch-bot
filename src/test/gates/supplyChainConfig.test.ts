import { load } from "cheerio";
import { isRecord, recordOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import test from "node:test";
import assert from "node:assert/strict";

import fs from "fs";
import path from "path";
import { itemAt } from "../itemAt.js";
import { requiredNumber, requiredText } from "../requiredValues.js";

const srcRoot = process.cwd();
const repoRoot = path.resolve(srcRoot, "..");
const dependabotPath = path.join(repoRoot, ".github", "dependabot.yml");
const dependencyReviewPath = path.join(repoRoot, ".github", "workflows", "dependency-review.yml");
const securityPath = path.join(repoRoot, "SECURITY.md");

function read(file: string): string {
  return fs.readFileSync(file, "utf8");
}

test("dependabot acopera npm, github-actions si cargo (crate-ul Rust)", () => {
  const text = read(dependabotPath);
  assert.match(text, /package-ecosystem:\s*"npm"/, "ecosistem npm");
  assert.match(text, /package-ecosystem:\s*"github-actions"/, "ecosistem github-actions");
  assert.match(text, /package-ecosystem:\s*"cargo"/, "ecosistem cargo (Rust)");
  assert.match(text, /directory:\s*"\/src\/native"/, "cargo pointeaza catre crate-ul Rust din /src/native");
});

test("zxing-cpp 0.5.6 ramane exclus cat timp imaginea Docker compileaza cu GCC 12", () => {
  const text = read(dependabotPath);
  const dockerfile = read(path.join(repoRoot, "Dockerfile"));
  if (!/rust:[^\s]*-bookworm/.test(dockerfile)) return;
  assert.match(text, /dependency-name: "zxing-cpp"\s+versions: \["0\.5\.6"\]/,
    "0.5.6 foloseste cod C++ pe care GCC 12 din Debian bookworm nu il compileaza, iar imaginea ar pica la build");
});

test("toate actions din workflow-uri sunt pinuite pe commit SHA (supply chain: tag-urile sunt mutabile)", () => {
  const workflowsDir = path.join(repoRoot, ".github", "workflows");
  const offenders: string[] = [];
  for (const file of fs.readdirSync(workflowsDir).filter((f: string) => f.endsWith(".yml"))) {
    const text = read(path.join(workflowsDir, file));
    for (const rawLine of text.split(String.fromCharCode(10))) {
      const line = rawLine.replace(String.fromCharCode(13), String());
      const match = line.match(/uses:\s*([^\s]+)/);
      if (!match) continue;
      const ref = itemAt(match, 1);
      if (ref.startsWith("./")) continue;
      if (!/@[0-9a-f]{40}$/.test(ref)) offenders.push(`${file}: ${ref}`);
    }
  }
  assert.deepEqual(offenders, [], "fiecare uses: extern trebuie pinuit pe SHA de commit (Dependabot github-actions le actualizeaza controlat)");
});

test("dependency-review ruleaza actiunea blocking neconditionat (fail-closed real)", () => {
  const text = read(dependencyReviewPath);
  assert.match(text, /actions\/dependency-review-action@[0-9a-f]{40}/, "foloseste dependency-review-action pinuita pe SHA");
  assert.match(text, /fail-on-severity:\s*moderate/, "blocheaza la severitate moderate+");
  assert.ok(!/dependency-graph\b/.test(text) && !/dependency_graph\?\.status/.test(text), "fara gate pe statusul dependency graph (nesigur pe repo-uri publice, unde graph-ul e mereu activat dar API-ul intoarce undefined - masca faptul ca actiunea nu rula niciodata)");
  assert.ok(!/if:\s/.test(text), "actiunea ruleaza neconditionat (fara `if:` care ar putea-o sari -> verde fals)");
  assert.ok(!/^\s*paths:/m.test(text), "ruleaza pe toate PR-urile catre main (fara filtru paths), deci e requireable ca status check");
});

test("dependency-audit ruleaza pe PR-urile care schimba lockfile-urile (npm + cargo audit blocheaza, nu doar manual/schedule) (R12 #2)", () => {
  const text = read(path.join(repoRoot, ".github", "workflows", "dependency-audit.yml"));
  assert.match(text, /pull_request:/, "are trigger pull_request, deci blocheaza PR-uri, nu doar manual/schedule");
  assert.match(text, /src\/package-lock\.json/, "ruleaza cand se schimba package-lock.json");
  assert.match(text, /src\/native\/Cargo\.lock/, "ruleaza cand se schimba Cargo.lock");
  assert.match(text, /npm audit/, "contine npm audit");
  assert.match(text, /cargo audit/, "contine cargo audit");
});

test("scripturile de staging smoke nu mai raporteaza verde la skip fara opt-out explicit", () => {
  const httpSmoke = read(path.join(repoRoot, "src", "scripts", "stagingSmoke.ts"));
  const discordSmoke = read(path.join(repoRoot, "src", "scripts", "stagingDiscordSmoke.ts"));
  for (const text of [httpSmoke, discordSmoke]) {
    assert.match(text, /ALLOW_STAGING_SMOKE_SKIP/, "skip-ul cere ALLOW_STAGING_SMOKE_SKIP=true");
    assert.match(text, /return 1/, "fara opt-out, lipsa secretelor inseamna esec (exit non-zero), nu verde fals");
  }
});

test("SECURITY.md documenteaza setarile de repo de securitate (confirmate enabled)", () => {
  const text = read(securityPath);
  assert.match(text, /Dependency graph/, "documenteaza dependency graph");
  assert.match(text, /Dependabot security updates/, "documenteaza Dependabot security updates");
  assert.match(text, /required status checks/i, "documenteaza required status checks in branch protection");
  assert.match(text, /Dependency Review/, "documenteaza Dependency Review ca status check pe fiecare PR");
});

test("dependency-audit pinuieste versiunea cargo-audit (instalarea live flotanta poate schimba rezultatul intre rulari)", () => {
  const text = read(path.join(repoRoot, ".github", "workflows", "dependency-audit.yml"));
  assert.match(text, /cargo install cargo-audit --locked --version \d+\.\d+\.\d+/, "cargo-audit instalat cu versiune fixata");
});

test("Dockerfile nu instaleaza rustup prin curl | sh; toolchain-ul vine din imaginea oficiala rust, sincronizata cu rust-toolchain.toml", () => {
  const dockerfile = read(path.join(repoRoot, "Dockerfile"));
  assert.ok(!dockerfile.includes("sh.rustup.rs"), "fara script remote executat direct (curl | sh) pentru rustup");
  assert.ok(!/curl[^\n]*\|\s*sh/.test(dockerfile), "niciun curl | sh in Dockerfile");
  const imageMatch = dockerfile.match(/FROM rust:(\d+\.\d+\.\d+)-slim-bookworm@sha256:[0-9a-f]{64} AS rust-toolchain/);
  assert.ok(imageMatch, "toolchain-ul Rust vine dintr-un stage FROM rust:<versiune>-slim-bookworm");
  assert.match(dockerfile, /COPY --from=rust-toolchain \/usr\/local\/rustup \/usr\/local\/rustup/, "copiaza rustup din imaginea oficiala");
  assert.match(dockerfile, /COPY --from=rust-toolchain \/usr\/local\/cargo \/usr\/local\/cargo/, "copiaza cargo din imaginea oficiala");
  const toolchainToml = read(path.join(repoRoot, "src", "native", "rust-toolchain.toml"));
  const channelMatch = toolchainToml.match(/channel = "(\d+\.\d+\.\d+)"/);
  assert.ok(channelMatch, "rust-toolchain.toml are channel pinuit");
  assert.equal(imageMatch[1], channelMatch[1],
    "versiunea imaginii rust din Dockerfile trebuie sa ramana sincronizata cu channel-ul din rust-toolchain.toml");
});

test("imaginile de baza sunt fixate pe digest, iar Dependabot il improspateaza", () => {
  const dockerfile = read(path.join(repoRoot, "Dockerfile"));
  const external = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map(match => itemAt(match, 1));
  assert.equal(external.length, 5);
  assert.deepEqual(external.filter(image => image !== "scratch" && !/@sha256:[0-9a-f]{64}$/.test(image)), []);
  assert.equal(new Set(external.filter(image => image.startsWith("node:"))).size, 1, "build si runtime folosesc aceeasi baza");
  assert.match(read(path.join(repoRoot, ".github", "dependabot.yml")), /package-ecosystem: "docker"/, "un digest fara improspatare automata ar ingheta patch-urile");
});

function minimumVersionOf(range: string | undefined): [number, number, number] | null {
  const match = /^>=\s*(\d+)\.(\d+)\.(\d+)/.exec(range ?? "");
  return match ? [requiredNumber(match[1]), requiredNumber(match[2]), requiredNumber(match[3])] : null;
}

function coversPatchedVersion(range: string | undefined, patched: [number, number, number]): boolean {
  const minimum = minimumVersionOf(range);
  if (!minimum) return false;
  for (let index = 0; index < patched.length; index += 1) {
    if (minimum[index] !== patched[index]) return itemAt(minimum, index) > itemAt(patched, index);
  }
  return true;
}

test("pragul de versiune patch-uita accepta bump-uri si refuza coborarile sau intervalele fara minim", () => {
  assert.equal(coversPatchedVersion(">=8.23.0", [8, 23, 0]), true);
  assert.equal(coversPatchedVersion(">=8.100.1 <9", [8, 23, 0]), true);
  assert.equal(coversPatchedVersion(">=8.22.9", [8, 23, 0]), false);
  assert.equal(coversPatchedVersion("^8.23.0", [8, 23, 0]), false);
  assert.equal(coversPatchedVersion(undefined, [8, 23, 0]), false);
});

test("package.json pinuieste prin overrides versiunile patch-uite ale dep-urilor tranzitive cu CVE (form-data, ws, undici, css-what, parse5)", () => {
  const overrides = valueAt(JSON.parse(read(path.join(srcRoot, "package.json"))), "overrides");
  assert.ok(isRecord(overrides), "exista un camp overrides pentru pin-urile de securitate ale dep-urilor tranzitive");
  const direct = (name: string): string | undefined => {
    const value = overrides[name];
    return typeof value === "string" ? value : undefined;
  };
  const nested = (parent: string, name: string): string | undefined => {
    const value = valueAt(overrides, parent, name);
    return typeof value === "string" ? value : undefined;
  };
  assert.ok(coversPatchedVersion(direct("form-data"), [4, 0, 6]), "form-data pinuit la >=4.0.6 (CVE-2026-12143)");
  assert.ok(coversPatchedVersion(direct("ws"), [8, 23, 0]), "ws pinuit la >=8.23.0 (CVE-2026-140009, DoS prin raspunsuri Pong nelimitate)");
  assert.ok(coversPatchedVersion(nested("discord.js", "undici"), [6, 27, 0]), "undici sub discord.js pinuit pe linia 6.x patch-uita (>=6.27.0, CVE-2026-12151) ca sa nu fortam discord.js pe 7.x");
  assert.ok(coversPatchedVersion(nested("cheerio", "undici"), [7, 28, 0]), "undici sub cheerio pinuit la >=7.28.0 (CVE-2026-12151 + CVE-2026-6734 + CVE-2026-9697)");
  assert.ok(coversPatchedVersion(nested("cheerio", "css-what"), [8, 1, 0]), "css-what sub cheerio pinuit la >=8.1.0 (GHSA-4x64-245j-54h4 + GHSA-2xp8-p559-r942 + GHSA-9j36-46c5-8qff)");
  assert.ok(coversPatchedVersion(nested("cheerio", "parse5"), [8, 1, 1]), "parse5 sub cheerio pinuit la >=8.1.1 (GHSA-wp8c-jm64-5g84, DoS prin perechi de surogate gresite); seria 7 nu are fix");
  assert.ok(coversPatchedVersion(nested("cheerio", "parse5-htmlparser2-tree-adapter"), [8, 0, 2]), "adaptorul htmlparser2 urca odata cu parse5 8, altfel ar trage din nou parse5 7");
  assert.ok(coversPatchedVersion(nested("cheerio", "parse5-parser-stream"), [8, 1, 1]), "parser-stream urca odata cu parse5 8, altfel ar trage din nou parse5 7");
});

test("selectoarele cheerio raman functionale cu css-what 8 fortat sub css-select 5", () => {
  const $ = load('<div class="b"><a href="/x/app/12">t</a><p>q</p><span data-k="V">s</span></div>');
  for (const selector of ['div.b > a[href*="/app/"]', "p:contains(q)", 'a ~ span[data-k="v" i]', "div:has(> a) p:first-of-type"]) {
    assert.equal($(selector).length, 1, selector);
  }
});

test("domutils sub cheerio este seria 4 patch-uita, cu exporturile din seria 3 pastrate de pachetul local", async () => {
  const manifest = JSON.parse(read(path.join(srcRoot, "package.json")));
  assert.equal(valueAt(manifest, "overrides", "cheerio", "domutils"), "$domutils", "seria 3 nu are fix pentru CVE-2026-145164 si CVE-2026-145165");
  assert.equal(valueAt(manifest, "dependencies", "domutils"), "file:vendor/domutils-compat");
  const patched = requiredText(valueAt(JSON.parse(read(path.join(srcRoot, "vendor", "domutils-compat", "package.json"))), "dependencies", "domutils-patched"));
  assert.match(patched, /^npm:domutils@4\.(?:[1-9]|\d{2,})\.\d+$/, "domutils ramane pe >=4.1.0");
  const lock: unknown = JSON.parse(read(path.join(srcRoot, "package-lock.json")));
  const vulnerable = Object.entries(recordOf(valueAt(lock, "packages")))
    .filter(([name, entry]) => /(^|\/)domutils$/.test(name) && valueAt(entry, "link") !== true);
  assert.deepEqual(vulnerable.map(([name]) => name), [], "nicio copie domutils 3 nu ramane in lockfile");

  const exported: unknown = await import(String("domutils"));
  for (const name of ["isTag", "isCDATA", "isText", "isComment", "isDocument", "hasChildren", "removeSubsets", "findOne"]) {
    assert.equal(typeof valueAt(exported, name), "function", `cheerio-select si css-select cer ${name}`);
  }
});

test("cheerio parseaza documente complete si surogate izolate cu parse5 8 fortat sub el", () => {
  const $ = load("<!doctype html><html><body><table><tr><td>x</td></tr></table><p>a\uD800b</p></body></html>");
  assert.equal($("td").text(), "x");
  assert.equal($("p").text().length, 3);
  assert.match($.html(), /<tbody>/, "arborele e construit de parse5 (tbody implicit), nu de htmlparser2");
});

test("CHANGELOG-ul foloseste strategia de merge union ca sa nu mai produca conflicte intre PR-uri append-only", () => {
  const gitattributes = read(path.join(repoRoot, ".gitattributes"));
  assert.match(gitattributes, /^CHANGELOG\.md\s+merge=union\s*$/m,
    ".gitattributes mapeaza CHANGELOG.md pe merge=union (PR-urile doar adauga randuri in varful aceleiasi sectiuni)");
});

test("typescript 6 ramane pinuit pentru Compiler API cat timp verificatoarele il importa, iar Dependabot nu propune major-ul", () => {
  const manifest: unknown = JSON.parse(read(path.join(repoRoot, "src", "package.json")));
  const pinned = valueAt(manifest, "devDependencies", "typescript");
  const usesCompilerApi = fs.readdirSync(path.join(repoRoot, "src", "scripts"))
    .filter((file: string) => file.endsWith(".ts"))
    .some((file: string) => read(path.join(repoRoot, "src", "scripts", file)).includes("from \"typescript\""));
  if (!usesCompilerApi || typeof pinned !== "string" || !pinned.startsWith("6.")) return;
  assert.match(
    read(dependabotPath),
    /dependency-name: "typescript"\s+update-types: \["version-update:semver-major"\]/,
    "pachetul typescript 7 nu mai exporta Compiler API-ul (createSourceFile, SyntaxKind), deci un bump major rupe verificatoarele AST; compilatorul 7 vine separat prin @typescript/native"
  );
});
