import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { DatabaseNotEmptyError, restoreDatabaseBackup, verifyBackup, type BackupSummary } from "../infra/mongo/databaseBackup.js";
import { errorMessage } from "../shared/errors.js";

interface RestoreRequest {
  file: string;
  mode: "verify" | "restore" | "replace";
}

const USAGE = "Folosire: npm run db:restore -- <fisier.ndjson.gz> [--verify | --replace]";

export function parseRestoreRequest(args: readonly string[]): RestoreRequest {
  const files = args.filter(arg => !arg.startsWith("--"));
  const flags = args.filter(arg => arg.startsWith("--"));
  const [file] = files;
  if (file === undefined || files.length > 1 || flags.length > 1) throw new Error(USAGE);
  const [flag] = flags;
  if (flag !== undefined && flag !== "--verify" && flag !== "--replace") throw new Error(USAGE);
  return { file, mode: flag === "--verify" ? "verify" : flag === "--replace" ? "replace" : "restore" };
}

function describe(summary: BackupSummary): string {
  const total = Object.values(summary.collections).reduce((sum, count) => sum + count, 0);
  return `${total} documente din ${Object.keys(summary.collections).length} colectii, copie din ${summary.createdAt.toISOString()}`;
}

async function main(): Promise<void> {
  const request = parseRestoreRequest(process.argv.slice(2));
  if (request.mode === "verify") {
    console.log(`Copia este completa: ${describe(await verifyBackup(request.file))}`);
    return;
  }
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error("MONGO_URI lipseste din src/.env");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    const database = mongoose.connection.db;
    if (!database) throw new Error("Conexiunea MongoDB nu are o baza selectata");
    const summary = await restoreDatabaseBackup(database, request.file, { replace: request.mode === "replace" });
    console.log(`Restaurare terminata in ${database.databaseName}: ${describe(summary)}`);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((err: unknown) => {
    console.error(errorMessage(err));
    if (err instanceof DatabaseNotEmptyError) console.error("Pentru a inlocui datele existente cu cele din copie, opreste botul si adauga --replace.");
    process.exitCode = 1;
  });
}
