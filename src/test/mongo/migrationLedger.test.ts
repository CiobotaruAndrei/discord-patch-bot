import { requiredText } from "../requiredValues.js";
import test from "node:test";
import assert from "node:assert/strict";

import { createMigrations } from "../../infra/mongo/migrations.js";
import { MigrationDriftError, planMigrations } from "../../infra/mongo/migrations/migrationLedger.js";
import { MigrationLockLostError, keepLockAlive } from "../../infra/mongo/migrations/migrationLockLease.js";
import { MIGRATION_MANIFEST } from "../../infra/mongo/migrations/migrationManifest.js";
import { ALL_MIGRATIONS } from "../../infra/mongo/migrations/registry.js";

import type { LedgerEntry, LedgerStatus } from "../../infra/mongo/migrations/migrationLedger.js";
import type { Migration, MigrationCollectionLike, MigrationDocument } from "../../infra/mongo/migrations/migrationTypes.js";

const MANIFEST = { 1: { checksum: "a" }, 2: { checksum: "b" }, 3: { checksum: "c", equivalentTo: ["c-vechi"] } };
const migration = (id: number): Migration => ({ id, name: `m${id}`, up: async () => undefined });
const MIGRATIONS = [1, 2, 3].map(migration);
const LAST_ID = Math.max(...ALL_MIGRATIONS.map(item => item.id));

function ledger(...entries: Array<[number, string, LedgerStatus]>): Map<number, LedgerEntry> {
  return new Map(entries.map(([id, checksum, status]) => [id, { id, name: `m${id}`, checksum, status }]));
}

const ids = (migrations: readonly Migration[]): number[] => migrations.map(item => item.id);

function memoryCollection(documents: MigrationDocument[]): MigrationCollectionLike {
  return {
    async findOne(filter) { return documents.find(document => document._id === filter._id) ?? null; },
    async *find() { yield* documents; },
    async updateOne(filter, update) {
      const id = requiredText(filter._id);
      let document = documents.find(item => item._id === id);
      if (!document) documents.push(document = { _id: id });
      if (!Array.isArray(update)) Object.assign(document, update.$set);
      return {};
    },
    async updateMany() { return {}; },
    async bulkWrite() { return {}; }
  };
}

function setup(stored: { system?: MigrationDocument[]; ledger?: MigrationDocument[] } = {}) {
  const collections = new Map([["system", stored.system ?? []], ["migrationLedger", stored.ledger ?? []]]);
  const documentsOf = (name: string): MigrationDocument[] => {
    const documents = collections.get(name) ?? [];
    collections.set(name, documents);
    return documents;
  };
  const locks: Array<string | null> = [];
  const runtime = createMigrations({
    mongoose: { connection: { db: {}, collection: name => memoryCollection(documentsOf(name)) } },
    acquireDbLock: async () => locks.length > 0 ? locks.shift() ?? null : "token",
    renewDbLock: async () => true,
    releaseDbLock: async () => undefined
  });
  return { ...runtime, documentsOf, locks };
}

const recorded = (item: Migration, changes: Record<string, unknown> = {}): MigrationDocument => ({
  _id: `migration-${item.id}`,
  migrationId: item.id,
  name: item.name,
  checksum: MIGRATION_MANIFEST[item.id]?.checksum,
  status: "applied",
  ...changes
});

test("o migrare cu ID mai mic decat ultima aplicata ruleaza, nu e sarita", () => {
  const plan = planMigrations(MIGRATIONS, ledger([1, "a", "applied"], [3, "c", "applied"]), 3, MANIFEST);
  assert.deepEqual([ids(plan.pending), ids(plan.adopt), ids(plan.completed)], [[2], [], [1, 3]]);
});

test("o baza veche, fara registru, e preluata din lastApplied", () => {
  const plan = planMigrations(MIGRATIONS, ledger(), 2, MANIFEST);
  assert.deepEqual([ids(plan.adopt), ids(plan.pending)], [[1, 2], [3]]);
});

test("o preluare intrerupta continua de unde a ramas", () => {
  const plan = planMigrations(MIGRATIONS, ledger([1, "a", "adopted"]), 2, MANIFEST);
  assert.deepEqual([ids(plan.adopt), ids(plan.pending)], [[2], [3]]);
});

test("o migrare esuata sau intrerupta se reia chiar daca lastApplied o acopera", () => {
  const plan = planMigrations(MIGRATIONS, ledger([1, "a", "applied"], [2, "b", "failed"], [3, "c", "running"]), 3, MANIFEST);
  assert.deepEqual([ids(plan.pending), ids(plan.adopt)], [[2, 3], []]);
});

test("continutul schimbat dupa aplicare opreste pornirea, o amprenta declarata echivalenta nu", () => {
  assert.throws(() => planMigrations(MIGRATIONS, ledger([1, "altceva", "applied"]), 1, MANIFEST), MigrationDriftError);
  assert.deepEqual(ids(planMigrations(MIGRATIONS, ledger([3, "c-vechi", "applied"]), 0, MANIFEST).completed), [3]);
});

test("rularea scrie registrul si un al doilea boot nu mai aplica nimic", async () => {
  const fixture = setup();
  const first = await fixture.runMigrations(() => undefined);
  assert.deepEqual(first.applied, ids(ALL_MIGRATIONS));
  const entries = fixture.documentsOf("migrationLedger");
  assert.equal(entries.length, ALL_MIGRATIONS.length);
  assert.ok(entries.every(entry => entry.status === "applied" && typeof entry.durationMs === "number"));
  const second = await fixture.runMigrations(() => undefined);
  assert.deepEqual([second.applied, second.skipped], [[], ALL_MIGRATIONS.length]);
});

test("completarea unui gol nu coboara lastApplied, iar o migrare din viitor e doar semnalata", async () => {
  const fixture = setup({
    system: [{ _id: "migrationState", lastApplied: LAST_ID + 1 }],
    ledger: [
      ...ALL_MIGRATIONS.filter(item => item.id !== 2).map(item => recorded(item)),
      recorded(migration(LAST_ID + 1), { checksum: "viitor" })
    ]
  });
  const warnings: string[] = [];
  const result = await fixture.runMigrations((level, _scope, message) => { if (level === "WARN") warnings.push(String(message)); });
  assert.deepEqual(result.applied, [2]);
  assert.equal(fixture.documentsOf("system")[0]?.lastApplied, LAST_ID + 1);
  assert.match(warnings.join("\n"), new RegExp(`#${LAST_ID + 1}.*necunoscuta`));
});

test("o intrare ilizibila in registru opreste pornirea", async () => {
  const [first] = ALL_MIGRATIONS;
  assert.ok(first);
  const fixture = setup({ ledger: [recorded(first, { status: "gata" })] });
  await assert.rejects(fixture.runMigrations(() => undefined), MigrationDriftError);
});

test("instanta care asteapta preia migrarile daca cealalta a murit", async () => {
  const fixture = setup();
  fixture.locks.push(null, null, "token");
  const result = await fixture.runMigrations(() => undefined, { sleep: async () => undefined });
  assert.deepEqual([result.waited, result.applied], [true, ids(ALL_MIGRATIONS)]);
});

test("lock-ul se reinnoieste, iar pierderea lui opreste migrarile", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let clock = 0;
  const answers: Array<() => Promise<boolean>> = [
    async () => true,
    async () => { throw new Error("retea"); },
    async () => false
  ];
  const errors: unknown[] = [];
  const lease = keepLockAlive({
    renew: async () => (answers.shift() ?? (async () => false))(),
    ttlMs: 300,
    now: () => clock,
    onRenewError: error => errors.push(error)
  });
  const advance = async (ms: number): Promise<void> => {
    clock += ms;
    t.mock.timers.tick(ms);
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  await advance(100);
  clock = 350;
  assert.doesNotThrow(() => lease.assertHeld(), "reinnoirea a impins expirarea la 400");
  await advance(0);
  t.mock.timers.tick(100);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(errors.length, 1);
  assert.doesNotThrow(() => lease.assertHeld(), "o eroare trecatoare nu inseamna lock pierdut");
  t.mock.timers.tick(100);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.throws(() => lease.assertHeld(), MigrationLockLostError);
  await lease.stop();
});

test("fara nicio reinnoire reusita, lock-ul expira dupa durata lui", async () => {
  let clock = 0;
  const lease = keepLockAlive({ renew: async () => true, ttlMs: 60_000, now: () => clock, onRenewError: () => undefined });
  clock = 60_000;
  assert.throws(() => lease.assertHeld(), MigrationLockLostError);
  await lease.stop();
});
