"use strict";

import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import { createFailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { TextPerLanguage } from "../../shared/language/botLanguage.js";

type AdminAlert = (kind: AdminAlertKind, title: TextPerLanguage, body: TextPerLanguage, guildId?: string) => Promise<unknown>;
type ErrorFormatter = (err: unknown) => string;

interface DatabaseStartupDeps {
  connectMongo: () => Promise<void>;
  waitForMongoReady: (timeoutMs?: number) => Promise<boolean>;
  runMigrations: (logger: LoggerFunction) => Promise<{ applied: number[] }>;
  migrationsContinueOnError: boolean;
  recoverOperationJournal: () => Promise<{ recovered: number; failed: number }>;
  logger: LoggerFunction;
  adminAlert: AdminAlert;
  errorMessage: ErrorFormatter;
  errorDetail: ErrorFormatter;
}

export async function runDatabaseStartupPhase(deps: DatabaseStartupDeps): Promise<void> {
  const { connectMongo, waitForMongoReady, runMigrations, migrationsContinueOnError, recoverOperationJournal, logger, adminAlert, errorMessage, errorDetail } = deps;
  const failures = createFailureLog(logger, "BOOT");
  await connectMongo();
  const mongoReady = await waitForMongoReady(10000);
  if (!mongoReady) {
    logger("WARN", "BOOT", "Mongo nu a confirmat conexiunea in timp util");
  }
  try {
    const migrations = await runMigrations(logger);
    if (migrations.applied.length) {
      logger("INFO", "MIGRATE", `Migrari aplicate: ${migrations.applied.join(", ")}`);
    }
  } catch (migErr) {
    if (!migrationsContinueOnError) {
      logger("ERROR", "MIGRATE", "Migrari esuate la boot — opresc pornirea (fail-fast pentru integritatea schemei; seteaza MIGRATIONS_CONTINUE_ON_ERROR=true ca sa pornesti oricum, pe propriul risc)", errorDetail(migErr));
      throw migErr;
    }
    logger("ERROR", "MIGRATE", "Migrari esuate la boot — continui fara ele (MIGRATIONS_CONTINUE_ON_ERROR=true; risc de schema inconsistenta, retry la urmatorul restart)", errorDetail(migErr));
    adminAlert("boot:migrations", "Migrari DB esuate la pornire (pornit oricum)", errorMessage(migErr)).catch(failures.instead("adminAlert", null));
  }
  try {
    const result = await recoverOperationJournal();
    if (result.recovered > 0 || result.failed > 0) {
      logger("INFO", "BOOT", `Jurnal operatii: ${result.recovered} operatii recuperate dupa crash, ${result.failed} inca in asteptare`);
    }
  } catch (journalErr) {
    logger("WARN", "BOOT", "Recuperarea jurnalului de operatii la boot a esuat (botul porneste; recuperarea periodica o reia automat)", errorMessage(journalErr));
  }
}

interface CacheHydrationDeps {
  hydrateCaches: () => Promise<void>;
  logger: LoggerFunction;
  errorMessage: ErrorFormatter;
}

export async function runCacheHydrationPhase(deps: CacheHydrationDeps): Promise<void> {
  try {
    await deps.hydrateCaches();
  } catch (hydrateErr) {
    deps.logger("WARN", "BOOT", "Hidratarea cache-ului din snapshot a esuat", deps.errorMessage(hydrateErr));
  }
}

interface HttpStartupDeps {
  httpServer: {
    on: (event: "error", listener: (err: Error) => void) => void;
    listen: (port: number | string, callback?: () => void) => void;
  };
  port: number | string;
  logger: LoggerFunction;
  adminAlert: AdminAlert;
  errorMessage: ErrorFormatter;
  errorDetail: ErrorFormatter;
}

export function runHttpStartupPhase(deps: HttpStartupDeps): void {
  const { httpServer, port, logger, adminAlert, errorMessage, errorDetail } = deps;
  const failures = createFailureLog(logger, "HTTP");
  httpServer.on("error", (err: Error) => {
    logger("ERROR", "HTTP", `httpServer error (port=${port})`, errorDetail(err));
    adminAlert("http:listen", "Eroare HTTP server", errorMessage(err)).catch(failures.instead("adminAlert", null));
  });
  httpServer.listen(port, () => {
    logger("INFO", "HTTP", `Health/metrics server pornit pe port ${port}`);
  });
}

interface DiscordStartupDeps {
  client: { login: (token: string) => Promise<unknown> };
  token: string;
}

export async function runDiscordStartupPhase(deps: DiscordStartupDeps): Promise<void> {
  await deps.client.login(deps.token);
}
