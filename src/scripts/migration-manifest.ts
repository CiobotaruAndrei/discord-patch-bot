import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { MIGRATION_MANIFEST } from "../infra/mongo/migrations/migrationManifest.js";
import { numberFrom } from "../shared/plainValues.js";

type ManifestEntry = { checksum: string; equivalentTo?: readonly string[] };
type Manifest = Record<number, ManifestEntry>;

const MIGRATION_FILE = /^m(\d+)_\w+\.ts$/;

export function migrationChecksum(source: string): string {
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const tokens: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword) return;
    const children = node.getChildren(file);
    if (children.length === 0) tokens.push(node.getText(file).replace(/\r\n/g, "\n"));
    else children.forEach(visit);
  };
  visit(file);
  return createHash("sha256").update(tokens.filter(token => token.length > 0).join("\u0000")).digest("hex").slice(0, 32);
}

export function readMigrationChecksums(migrationsDir: string): Map<number, string> {
  const checksums = new Map<number, string>();
  for (const name of fs.readdirSync(migrationsDir)) {
    const id = numberFrom(MIGRATION_FILE.exec(name)?.[1]);
    if (!Number.isInteger(id)) continue;
    if (checksums.has(id)) throw new Error(`Doua migrari folosesc ID-ul ${id}; redenumeste-o pe cea noua`);
    checksums.set(id, migrationChecksum(fs.readFileSync(path.join(migrationsDir, name), "utf8")));
  }
  return new Map([...checksums].sort(([left], [right]) => left - right));
}

export function reconcileManifest(current: Manifest, checksums: ReadonlyMap<number, string>, acceptEquivalent: boolean): Manifest {
  const next: Manifest = {};
  const changed: number[] = [];
  for (const [id, checksum] of checksums) {
    const entry = current[id];
    if (!entry || entry.checksum === checksum) {
      next[id] = entry ?? { checksum };
      continue;
    }
    changed.push(id);
    const previous = [...(entry.equivalentTo ?? []), entry.checksum].filter(value => value !== checksum);
    next[id] = { checksum, equivalentTo: [...new Set(previous)] };
  }
  if (changed.length > 0 && !acceptEquivalent) {
    throw new Error(
      `Migrarile ${changed.map(id => `#${id}`).join(", ")} si-au schimbat continutul. O migrare livrata nu se editeaza: ` +
      "adauga una noua. Daca schimbarea chiar nu modifica efectul, ruleaza npm run build:ts, apoi npm run migrations:manifest:prebuilt -- --equivalent"
    );
  }
  return next;
}

function renderManifest(manifest: Manifest): string {
  const rows = Object.entries(manifest).map(([id, entry]) => {
    const equivalent = entry.equivalentTo?.length ? `, equivalentTo: ${JSON.stringify(entry.equivalentTo).replaceAll(",", ", ")}` : "";
    return `  ${id}: { checksum: "${entry.checksum}"${equivalent} }`;
  });
  return [
    "interface MigrationManifestEntry {",
    "  readonly checksum: string;",
    "  readonly equivalentTo?: readonly string[];",
    "}",
    "",
    "type MigrationManifest = Readonly<Record<number, MigrationManifestEntry>>;",
    "",
    "const MIGRATION_MANIFEST: MigrationManifest = {",
    rows.join(",\n"),
    "};",
    "",
    "export { MIGRATION_MANIFEST };",
    "export type { MigrationManifest };",
    ""
  ].join("\n");
}

function main(): void {
  const migrationsDir = path.resolve(process.cwd(), "infra", "mongo", "migrations");
  const manifestPath = path.join(migrationsDir, "migrationManifest.ts");
  const next = reconcileManifest(MIGRATION_MANIFEST, readMigrationChecksums(migrationsDir), process.argv.includes("--equivalent"));
  fs.writeFileSync(manifestPath, renderManifest(next));
  process.stdout.write(`migrationManifest.ts: ${Object.keys(next).length} migrari\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
