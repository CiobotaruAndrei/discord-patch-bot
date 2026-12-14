import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { MIGRATION_MANIFEST } from "../../infra/mongo/migrations/migrationManifest.js";
import { ALL_MIGRATIONS } from "../../infra/mongo/migrations/registry.js";
import { migrationChecksum, readMigrationChecksums, reconcileManifest } from "../../scripts/migration-manifest.js";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "infra", "mongo", "migrations");

test("fiecare migrare din registru are amprenta la zi, iar o migrare editata e prinsa aici", () => {
  const checksums = readMigrationChecksums(MIGRATIONS_DIR);
  assert.deepEqual([...checksums.keys()], ALL_MIGRATIONS.map(migration => migration.id));
  for (const [id, checksum] of checksums) {
    assert.equal(MIGRATION_MANIFEST[id]?.checksum, checksum, `migrarea #${id}: o migrare livrata nu se editeaza`);
  }
});

test("amprenta ignora formatarea si importurile de tip, dar nu comportamentul", () => {
  const base = "import type { A } from \"./a.js\";\nexport const up = () => 1;";
  assert.equal(migrationChecksum(base), migrationChecksum("export const up = () =>\r\n  1;"));
  assert.notEqual(migrationChecksum(base), migrationChecksum("export const up = () => 2;"));
});

test("o schimbare fara efect trebuie declarata explicit si pastreaza amprenta veche", () => {
  const current = { 1: { checksum: "vechi" } };
  const next = new Map([[1, "nou"], [2, "x"]]);
  assert.throws(() => reconcileManifest(current, next, false), /#1.*nu se editeaza/s);
  assert.deepEqual(reconcileManifest(current, next, true), {
    1: { checksum: "nou", equivalentTo: ["vechi"] },
    2: { checksum: "x" }
  });
});
