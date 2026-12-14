import type { Migration, MigrationCollectionLike } from "./migrationTypes.js";
import type { MigrationManifest } from "./migrationManifest.js";

type LedgerStatus = "running" | "failed" | "applied" | "adopted";

interface LedgerEntry {
  id: number;
  name: string;
  checksum: string;
  status: LedgerStatus;
}

interface LedgerPlan {
  adopt: Migration[];
  pending: Migration[];
  completed: Migration[];
  unknown: LedgerEntry[];
}

const MIGRATION_LEDGER_COLLECTION = "migrationLedger";
const COMPLETED: ReadonlySet<LedgerStatus> = new Set<LedgerStatus>(["applied", "adopted"]);
const STATUSES: ReadonlySet<string> = new Set<LedgerStatus>(["running", "failed", "applied", "adopted"]);

class MigrationDriftError extends Error {
  readonly code = "MIGRATION_DRIFT";

  constructor(problems: readonly string[]) {
    super(`Migrari aplicate deja nu mai corespund codului: ${problems.join("; ")}`);
    this.name = "MigrationDriftError";
  }
}

const isStatus = (value: unknown): value is LedgerStatus => typeof value === "string" && STATUSES.has(value);

async function readLedger(collection: MigrationCollectionLike): Promise<Map<number, LedgerEntry>> {
  const entries = new Map<number, LedgerEntry>();
  for await (const doc of collection.find({})) {
    const { migrationId, name, checksum, status } = doc;
    if (typeof migrationId !== "number" || typeof name !== "string" || typeof checksum !== "string" || !isStatus(status)) {
      throw new MigrationDriftError([`intrarea ${doc._id} din ${MIGRATION_LEDGER_COLLECTION} este invalida`]);
    }
    entries.set(migrationId, { id: migrationId, name, checksum, status });
  }
  return entries;
}

function manifestChecksum(manifest: MigrationManifest, id: number): string {
  const entry = manifest[id];
  if (!entry) throw new Error(`Migrarea #${id} nu are amprenta in migrationManifest.ts (ruleaza npm run migrations:manifest)`);
  return entry.checksum;
}

function driftOf(migration: Migration, entry: LedgerEntry, manifest: MigrationManifest): string | null {
  if (entry.name !== migration.name) {
    return `#${migration.id} a fost aplicata ca "${entry.name}", iar codul o numeste "${migration.name}"`;
  }
  const accepted = [manifestChecksum(manifest, migration.id), ...(manifest[migration.id]?.equivalentTo ?? [])];
  return accepted.includes(entry.checksum) ? null : `#${migration.id} (${migration.name}) are continut schimbat dupa aplicare`;
}

function planMigrations(
  migrations: readonly Migration[],
  ledger: ReadonlyMap<number, LedgerEntry>,
  lastApplied: number,
  manifest: MigrationManifest
): LedgerPlan {
  const plan: LedgerPlan = { adopt: [], pending: [], completed: [], unknown: [] };
  const completedIds = [...ledger.values()].filter(entry => COMPLETED.has(entry.status)).map(entry => entry.id);
  const highestRecorded = Math.max(0, ...completedIds);
  const drift: string[] = [];
  for (const migration of migrations) {
    manifestChecksum(manifest, migration.id);
    const entry = ledger.get(migration.id);
    if (entry && COMPLETED.has(entry.status)) {
      const problem = driftOf(migration, entry, manifest);
      if (problem) drift.push(problem);
      plan.completed.push(migration);
    } else if (migration.id <= lastApplied && migration.id > highestRecorded) {
      plan.adopt.push(migration);
    } else {
      plan.pending.push(migration);
    }
  }
  if (drift.length > 0) throw new MigrationDriftError(drift);
  const known = new Set(migrations.map(migration => migration.id));
  plan.unknown = [...ledger.values()].filter(entry => !known.has(entry.id));
  return plan;
}

function createLedgerWriter(collection: MigrationCollectionLike, manifest: MigrationManifest) {
  const identity = (migration: Migration) => ({
    migrationId: migration.id,
    name: migration.name,
    checksum: manifestChecksum(manifest, migration.id)
  });
  const write = (migration: Migration, fields: Record<string, unknown>, extra: Record<string, unknown> = {}) => collection.updateOne(
    { _id: `migration-${migration.id}` },
    { $set: { ...identity(migration), ...fields }, ...extra },
    { upsert: true }
  );
  return {
    adopted: (migration: Migration, at: Date) => write(migration, { status: "adopted", adoptedAt: at, adoptedFrom: "migrationState.lastApplied" }),
    started: (migration: Migration, at: Date) => write(migration, { status: "running", startedAt: at }, { $inc: { attempts: 1 } }),
    applied: (migration: Migration, at: Date, durationMs: number) => write(
      migration,
      { status: "applied", finishedAt: at, durationMs },
      { $unset: { lastError: "" } }
    ),
    failed: (migration: Migration, at: Date, durationMs: number, lastError: string) => write(
      migration,
      { status: "failed", finishedAt: at, durationMs, lastError }
    )
  };
}

export { MIGRATION_LEDGER_COLLECTION, MigrationDriftError, createLedgerWriter, planMigrations, readLedger };
export type { LedgerEntry, LedgerPlan, LedgerStatus };
