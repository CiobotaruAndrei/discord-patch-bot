import type { LockToken } from "./locks.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { Migration, MigrationCollectionLike, MigrationConnectionLike, MigrationMongooseLike } from "./migrations/migrationTypes.js";
import { errorMessage } from "../../shared/errors.js";
import { createLedgerWriter, MIGRATION_LEDGER_COLLECTION, planMigrations, readLedger } from "./migrations/migrationLedger.js";
import { keepLockAlive } from "./migrations/migrationLockLease.js";
import { MIGRATION_MANIFEST } from "./migrations/migrationManifest.js";
import type { LedgerPlan } from "./migrations/migrationLedger.js";
import type { LockLease } from "./migrations/migrationLockLease.js";
import { ALL_MIGRATIONS } from "./migrations/registry.js";

interface RunMigrationsResult {
  applied: number[];
  skipped: number;
  waited?: boolean;
}

interface RunMigrationsOptions {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
}

interface MigrationsContext {
  mongoose: MigrationMongooseLike;
  acquireDbLock: (jobName: string, ttlMs: number) => Promise<LockToken | null>;
  renewDbLock: (jobName: string, token: LockToken, ttlMs: number) => Promise<boolean>;
  releaseDbLock: (jobName: string, token: LockToken) => Promise<unknown>;
  runMigrations?: typeof runMigrations;
  ALL_MIGRATIONS?: Migration[];
}

const MIGRATION_LOCK_NAME = "db_migrations";
const MIGRATION_LOCK_TTL_MS = 5 * 60 * 1000;
const MIGRATION_WAIT_TIMEOUT_MS = MIGRATION_LOCK_TTL_MS + 60 * 1000;
const MIGRATION_WAIT_POLL_MS = 2 * 1000;
let runtimeContext: Pick<MigrationsContext, "mongoose" | "acquireDbLock" | "renewDbLock" | "releaseDbLock">;

interface MigrationRun {
  db: MigrationConnectionLike;
  logger: LoggerFunction;
  timing: Required<RunMigrationsOptions>;
}

async function readLastApplied(sysColl: MigrationCollectionLike): Promise<number> {
  const stateDoc = await sysColl.findOne({ _id: "migrationState" });
  return stateDoc && typeof stateDoc.lastApplied === "number" ? stateDoc.lastApplied : 0;
}

async function currentPlan(db: MigrationConnectionLike): Promise<{ plan: LedgerPlan; lastApplied: number }> {
  const lastApplied = await readLastApplied(db.collection("system"));
  const ledger = await readLedger(db.collection(MIGRATION_LEDGER_COLLECTION));
  return { plan: planMigrations(ALL_MIGRATIONS, ledger, lastApplied, MIGRATION_MANIFEST), lastApplied };
}

async function applyMigration(
  migration: Migration,
  lastApplied: number,
  { db, logger, timing }: MigrationRun,
  lease: LockLease
): Promise<number> {
  const writer = createLedgerWriter(db.collection(MIGRATION_LEDGER_COLLECTION), MIGRATION_MANIFEST);
  const start = timing.now();
  lease.assertHeld();
  logger("INFO", "MIGRATE", `Rulez migrarea #${migration.id}: ${migration.name}`);
  await writer.started(migration, new Date(start));
  try {
    await migration.up(db);
  } catch (err) {
    logger("ERROR", "MIGRATE", `Migrarea #${migration.id} (${migration.name}) a esuat`, err);
    await writer.failed(migration, new Date(timing.now()), timing.now() - start, errorMessage(err)).catch((ledgerError: unknown) =>
      logger("WARN", "MIGRATE", `Esecul migrarii #${migration.id} nu a putut fi scris in registru`, errorMessage(ledgerError)));
    throw err;
  }
  lease.assertHeld();
  const durationMs = timing.now() - start;
  const reached = Math.max(lastApplied, migration.id);
  await writer.applied(migration, new Date(timing.now()), durationMs);
  await db.collection("system").updateOne(
    { _id: "migrationState" },
    { $set: { lastApplied: reached, lastAppliedAt: new Date(timing.now()) } },
    { upsert: true }
  );
  logger("INFO", "MIGRATE", `Migrarea #${migration.id} finalizata in ${durationMs}ms`);
  return reached;
}

async function runUnderLock(run: MigrationRun, lockToken: LockToken): Promise<RunMigrationsResult> {
  const { db, logger, timing } = run;
  const { renewDbLock, releaseDbLock } = runtimeContext;
  const lease = keepLockAlive({
    renew: () => renewDbLock(MIGRATION_LOCK_NAME, lockToken, MIGRATION_LOCK_TTL_MS),
    ttlMs: MIGRATION_LOCK_TTL_MS,
    now: timing.now,
    onRenewError: error => logger("WARN", "MIGRATE", "Reinnoirea lock-ului de migrari a esuat; reincerc", errorMessage(error))
  });
  try {
    const { plan, lastApplied } = await currentPlan(db);
    for (const entry of plan.unknown) {
      logger("WARN", "MIGRATE", `Baza de date are migrarea #${entry.id} (${entry.name}), necunoscuta acestei versiuni a botului`);
    }
    const writer = createLedgerWriter(db.collection(MIGRATION_LEDGER_COLLECTION), MIGRATION_MANIFEST);
    for (const migration of plan.adopt) await writer.adopted(migration, new Date(timing.now()));
    if (plan.adopt.length > 0) logger("INFO", "MIGRATE", `${plan.adopt.length} migrari aplicate inainte de registru au fost trecute in el`);

    const applied: number[] = [];
    let reached = lastApplied;
    for (const migration of plan.pending) {
      reached = await applyMigration(migration, reached, run, lease);
      applied.push(migration.id);
    }
    return { applied, skipped: plan.completed.length + plan.adopt.length };
  } finally {
    await lease.stop();
    await releaseDbLock(MIGRATION_LOCK_NAME, lockToken).catch(() => null);
  }
}

async function waitForOtherInstanceMigrations(run: MigrationRun): Promise<RunMigrationsResult> {
  const { db, logger, timing } = run;
  logger("INFO", "MIGRATE", "Alta instanta ruleaza migrarile; astept sa se sincronizeze schema inainte de boot");
  const deadline = timing.now() + timing.waitTimeoutMs;
  for (;;) {
    const { plan } = await currentPlan(db);
    const missing = plan.pending.map(migration => `#${migration.id}`);
    if (missing.length === 0) {
      logger("INFO", "MIGRATE", "Schema sincronizata de alta instanta, continui boot-ul");
      return { applied: [], skipped: ALL_MIGRATIONS.length, waited: true };
    }
    if (timing.now() >= deadline) {
      throw new Error(`Timeout (${timing.waitTimeoutMs}ms) asteptand alta instanta sa termine migrarile (lipsesc ${missing.join(", ")}); schema poate fi inca neactualizata — opresc boot-ul (fail-fast; seteaza MIGRATIONS_CONTINUE_ON_ERROR=true ca sa pornesti oricum, pe propriul risc)`);
    }
    await timing.sleep(timing.pollIntervalMs);
    const lockToken = await runtimeContext.acquireDbLock(MIGRATION_LOCK_NAME, MIGRATION_LOCK_TTL_MS);
    if (lockToken) return { ...await runUnderLock(run, lockToken), waited: true };
  }
}

async function runMigrations(logger: LoggerFunction, options: RunMigrationsOptions = {}): Promise<RunMigrationsResult> {
  const timing: Required<RunMigrationsOptions> = {
    sleep: options.sleep || ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))),
    now: options.now || (() => Date.now()),
    waitTimeoutMs: options.waitTimeoutMs ?? MIGRATION_WAIT_TIMEOUT_MS,
    pollIntervalMs: options.pollIntervalMs ?? MIGRATION_WAIT_POLL_MS
  };
  const db = runtimeContext.mongoose.connection;
  if (!db.db) {
    logger("WARN", "MIGRATE", "Conexiunea Mongo nu e ready, sar peste migrari");
    return { applied: [], skipped: ALL_MIGRATIONS.length };
  }
  const run: MigrationRun = { db, logger, timing };
  const lockToken = await runtimeContext.acquireDbLock(MIGRATION_LOCK_NAME, MIGRATION_LOCK_TTL_MS);
  return lockToken ? runUnderLock(run, lockToken) : waitForOtherInstanceMigrations(run);
}

function buildMigrationsFrom(context: MigrationsContext) {
  runtimeContext = {
    mongoose: context.mongoose,
    acquireDbLock: context.acquireDbLock,
    renewDbLock: context.renewDbLock,
    releaseDbLock: context.releaseDbLock
  };

  return {
    runMigrations,
    ALL_MIGRATIONS
  };
}

function attachMigrations(target: MigrationsContext): void {
  Object.assign(target, buildMigrationsFrom(target));
}

attachMigrations.buildFrom = buildMigrationsFrom;

export default attachMigrations;
