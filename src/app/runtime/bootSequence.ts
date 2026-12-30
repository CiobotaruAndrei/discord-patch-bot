import { createFailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import { waitFor } from "../../shared/wait.js";
import type { SharedRuntimeDeps, DiscordClientLike, HttpServerLike } from "../appRuntimeContracts.js";
import { decodePendingDiscountSnapshot, decodeUpdateFetchSnapshot } from "../../sources/fetchSnapshotDecoding.js";
import { runCacheHydrationPhase, runDatabaseStartupPhase, runDiscordStartupPhase, runHttpStartupPhase } from "../lifecycle/bootPhases.js";

import { isNativeAddonAvailable } from "../../native/nativeAddon.js";

const MONGO_CONNECT_MAX_ATTEMPTS = 5;
const MONGO_CONNECT_INITIAL_BACKOFF_MS = 1000;
const MONGO_CONNECT_MAX_BACKOFF_MS = 16000;
const SNAPSHOT_MAX_AGE_MS = 30 * 60 * 1000;
const BOOT_ALERT_BUDGET_MS = 3000;

type ConnectMongoDeps = {
  mongoose: Pick<SharedRuntimeDeps["mongoose"], "connect">;
  errorMessage: SharedRuntimeDeps["errorMessage"];
  mongo: {
    logger: SharedRuntimeDeps["mongo"]["logger"];
    env: Pick<SharedRuntimeDeps["mongo"]["env"], "MONGO_URI" | "MONGO_MAX_POOL_SIZE">;
  };
};

type HydrateCachesDeps = {
  commands: Pick<SharedRuntimeDeps["commands"], "setUpdatesCache" | "setDealsCache">;
  mongo: Pick<SharedRuntimeDeps["mongo"], "logger" | "loadFetchSnapshot" | "loadDealsFetchSnapshots">;
  games: readonly { key: string }[];
};

async function connectMongoWithRetry(deps: ConnectMongoDeps): Promise<void> {
  const { mongoose, errorMessage, mongo } = deps;
  const { logger, env } = mongo;
  let backoff = MONGO_CONNECT_INITIAL_BACKOFF_MS;
  for (let attempt = 1; attempt <= MONGO_CONNECT_MAX_ATTEMPTS; attempt++) {
    try {
      await mongoose.connect(env.MONGO_URI, { maxPoolSize: env.MONGO_MAX_POOL_SIZE, monitorCommands: true });
      if (attempt > 1) logger("INFO", "BOOT", `Mongo conectat la incercarea ${attempt}/${MONGO_CONNECT_MAX_ATTEMPTS}`);
      return;
    } catch (err) {
      if (attempt === MONGO_CONNECT_MAX_ATTEMPTS) throw err;
      const jitter = Math.round(backoff * (0.5 + Math.random() * 0.5));
      logger("WARN", "BOOT", `Mongo connect a esuat (incercarea ${attempt}/${MONGO_CONNECT_MAX_ATTEMPTS}), reincerc in ${jitter}ms`, errorMessage(err));
      await waitFor(jitter);
      backoff = Math.min(backoff * 2, MONGO_CONNECT_MAX_BACKOFF_MS);
    }
  }
}

function validEntries<T>(payload: unknown, decode: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(payload)) return null;
  const valid = payload.flatMap(item => {
    const decoded = decode(item);
    return decoded === null ? [] : [decoded];
  });
  return payload.length > 0 && valid.length === 0 ? null : valid;
}

async function hydrateStartupCaches(deps: HydrateCachesDeps): Promise<void> {
  const { commands, mongo, games } = deps;
  const { logger, loadFetchSnapshot, loadDealsFetchSnapshots } = mongo;
  const now = timeNow();
  let hydratedUpdates = false;
  let hydratedDeals = 0;
  const updatesSnapshot = await loadFetchSnapshot("updates");
  const updates = validEntries(updatesSnapshot?.payload, decodeUpdateFetchSnapshot);
  const coversAllGames = games.every(game => updates?.some(entry => entry.game.key === game.key));
  if (updatesSnapshot && updates && coversAllGames && now - updatesSnapshot.fetchedAt.getTime() < SNAPSHOT_MAX_AGE_MS) {
    commands.setUpdatesCache(updates);
    hydratedUpdates = true;
  }
  for (const snapshot of await loadDealsFetchSnapshots()) {
    const deals = validEntries(snapshot.payload, decodePendingDiscountSnapshot);
    if (deals && now - snapshot.fetchedAt.getTime() < SNAPSHOT_MAX_AGE_MS) {
      commands.setDealsCache(snapshot.currency, deals);
      hydratedDeals++;
    }
  }
  if (hydratedUpdates || hydratedDeals) logger("INFO", "BOOT", `Cache hidratat din snapshot DB: updates=${hydratedUpdates}, deals=${hydratedDeals}`);
}

function createBootSequence(deps: SharedRuntimeDeps, context: { games: readonly { key: string }[]; client: DiscordClientLike; httpServer: HttpServerLike; guildInvalidationChannel: { start(): Promise<void> }; onMongoConnected: () => void; recoverOperationJournal?: () => Promise<{ recovered: number; failed: number }>; startOperationJournalRecovery?: () => void }): () => Promise<void> {
  const { errorMessage, errorDetail, redis, mongo } = deps;
  const { logger, env, adminAlert, waitForMongoReady, runMigrations } = mongo;
  const { client, httpServer, guildInvalidationChannel, onMongoConnected, recoverOperationJournal, startOperationJournalRecovery } = context;
  return async function start(): Promise<void> {
    try {
      if (!isNativeAddonAvailable()) logger("WARN", "BOOT", "Addon Rust indisponibil; rulez cu fallback TypeScript permis de configuratia mediului.");
      await runDatabaseStartupPhase({
        connectMongo: async () => {
          await connectMongoWithRetry(deps);
          onMongoConnected();
        },
        waitForMongoReady, runMigrations,
        migrationsContinueOnError: env.MIGRATIONS_CONTINUE_ON_ERROR,
        recoverOperationJournal,
        logger, adminAlert, errorMessage, errorDetail
      });
      startOperationJournalRecovery?.();
      await redis.connect();
      await guildInvalidationChannel.start();
      await runCacheHydrationPhase({ hydrateCaches: () => hydrateStartupCaches({ ...deps, games: context.games }), logger, errorMessage });
      runHttpStartupPhase({ httpServer, port: env.PORT, logger, adminAlert, errorMessage, errorDetail });
      await runDiscordStartupPhase({ client, token: env.DISCORD_TOKEN });
    } catch (err) {
      const failures = createFailureLog(logger, "BOOT");
      logger("ERROR", "BOOT", "Eroare la pornire", errorDetail(err));
      await Promise.race([
        adminAlert("boot:fatal", "Botul nu a putut porni", errorMessage(err)).catch(failures.instead("adminAlert", null)),
        new Promise<void>(resolve => {
          const timer = setTimeout(resolve, BOOT_ALERT_BUDGET_MS);
          if (typeof timer.unref === "function") timer.unref();
        })
      ]);
      throw err;
    }
  };
}

export { createBootSequence, connectMongoWithRetry, hydrateStartupCaches };

