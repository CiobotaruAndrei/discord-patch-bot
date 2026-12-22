import test from "node:test";
import assert from "node:assert/strict";

import fs from "fs";
import path from "path";

const srcRoot = process.cwd();
const schemas = fs.readFileSync(path.join(srcRoot, "infra", "mongo", "operationalSchemas.ts"), "utf8");
const repository = fs.readFileSync(path.join(srcRoot, "features", "command-security", "anti-raid", "antiRaidIncidentRepository.ts"), "utf8");

test("schema incidentelor anti-raid isi declara explicit campul rezervat errors", () => {
  const start = schemas.indexOf("const raidIncidentSchema");
  const end = schemas.indexOf("raidIncidentSchema.index", start);
  const schema = schemas.slice(start, end);
  assert.match(schema, /errors: \{ type: \[String\]/, "campul persistat ramane errors, fara migrare de date");
  assert.match(schema, /suppressReservedKeysWarning: true/, "avertismentul e oprit doar pe aceasta schema, unde umbrirea lui Document.errors nu are efect");
});

test("repository-ul incidentelor nu hidrateaza documente, deci errors nu umbreste erorile de validare Mongoose", () => {
  for (const hydrating of [/\.create\(/, /\.save\(/, /new model\b/, /\.insertMany\(/, /\.findOneAndUpdate\(/]) {
    assert.ok(!hydrating.test(repository), `${hydrating.source} ar produce un Document hidratat, unde campul errors ascunde doc.errors`);
  }
  const reads = repository.match(/model\.find(One)?\([^;]*;/g) ?? [];
  assert.ok(reads.length > 0, "repository-ul citeste incidente");
  for (const read of reads) {
    assert.match(read, /\.lean\(\)/, `citirea ${read.slice(0, 60)} trebuie sa fie lean`);
  }
});
