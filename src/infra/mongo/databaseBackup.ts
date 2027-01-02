import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import mongoose from "mongoose";
import { isRecord, recordOf, textOf } from "../../shared/unknownValues.js";
import { numberFrom, textFrom } from "../../shared/plainValues.js";

const { EJSON } = mongoose.mongo.BSON;
const FORMAT_VERSION = 1;
const FILE_PATTERN = /^baza-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})\.ndjson\.gz$/;
const PARTIAL_PATTERN = /^baza-.*\.partial$/;
const CHUNK_CHARS = 64 * 1024;
const RESTORE_BATCH = 500;
const NOT_RESTORABLE = new Set(["joblocks", "notificationOutbox"]);

export interface BackupSource {
  databaseName: string;
  listCollections: () => { toArray: () => PromiseLike<ReadonlyArray<{ name: string; type?: string }>> };
  collection: (name: string) => { find: (filter: Record<string, never>, options: { promoteValues: false }) => AsyncIterable<unknown> };
}

interface RestoreTarget {
  collection: (name: string) => {
    countDocuments: () => PromiseLike<number>;
    deleteMany: (filter: Record<string, never>) => PromiseLike<unknown>;
    insertMany: (documents: Record<string, unknown>[], options: { ordered: false }) => PromiseLike<unknown>;
  };
}

export interface BackupSummary {
  file: string;
  createdAt: Date;
  collections: Record<string, number>;
}

type BackupRecord =
  | { type: "header"; createdAt: Date }
  | { type: "document"; collection: string; document: Record<string, unknown> }
  | { type: "footer"; collections: Record<string, number> };

function backupFileName(createdAt: Date): string {
  return `baza-${createdAt.toISOString().slice(0, 19).replaceAll(":", "-")}.ndjson.gz`;
}

function backupDate(name: string): Date | null {
  const [, day, hour, minute, second] = FILE_PATTERN.exec(name) ?? [];
  return day && hour && minute && second ? new Date(`${day}T${hour}:${minute}:${second}Z`) : null;
}

export async function listBackups(directory: string): Promise<Array<{ file: string; createdAt: Date }>> {
  const names = await readdir(directory).catch((err: unknown) => {
    if (textOf(recordOf(err).code) === "ENOENT") return [];
    throw err;
  });
  return names
    .flatMap(name => {
      const createdAt = backupDate(name);
      return createdAt ? [{ file: path.join(directory, name), createdAt }] : [];
    })
    .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
}

async function* backupLines(source: BackupSource, createdAt: Date, counts: Record<string, number>): AsyncGenerator<string> {
  yield JSON.stringify({ format: FORMAT_VERSION, database: source.databaseName, createdAt: createdAt.toISOString() });
  const collections = (await source.listCollections().toArray())
    .filter(entry => entry.type !== "view" && !entry.name.startsWith("system.") && !NOT_RESTORABLE.has(entry.name))
    .map(entry => entry.name)
    .sort();
  for (const name of collections) {
    counts[name] = 0;
    for await (const document of source.collection(name).find({}, { promoteValues: false })) {
      counts[name]++;
      yield `{"collection":${JSON.stringify(name)},"document":${EJSON.stringify(recordOf(document), { relaxed: false })}}`;
    }
  }
  yield JSON.stringify({ collections: counts });
}

async function* inChunks(lines: AsyncIterable<string>): AsyncGenerator<string> {
  let chunk = "";
  for await (const line of lines) {
    chunk += `${line}\n`;
    if (chunk.length < CHUNK_CHARS) continue;
    yield chunk;
    chunk = "";
  }
  if (chunk) yield chunk;
}

async function flushToDisk(file: string): Promise<void> {
  const handle = await open(file, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function writeDatabaseBackup(source: BackupSource, directory: string, createdAt: Date, signal?: AbortSignal): Promise<BackupSummary> {
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, backupFileName(createdAt));
  const partial = `${file}.${process.pid}.partial`;
  const collections: Record<string, number> = {};
  try {
    await pipeline(
      Readable.from(inChunks(backupLines(source, createdAt, collections)), { objectMode: false }),
      createGzip(),
      createWriteStream(partial, { mode: 0o600 }),
      { signal }
    );
    await flushToDisk(partial);
    await rename(partial, file);
  } catch (err: unknown) {
    await rm(partial, { force: true });
    throw err;
  }
  return { file, createdAt, collections };
}

export async function pruneBackups(directory: string, keep: number): Promise<string[]> {
  const expired = (await listBackups(directory)).slice(keep).map(entry => entry.file);
  const abandoned = (await readdir(directory)).filter(name => PARTIAL_PATTERN.test(name)).map(name => path.join(directory, name));
  await Promise.all([...expired, ...abandoned].map(file => rm(file, { force: true })));
  return expired;
}

async function* linesOf(file: string): AsyncGenerator<string> {
  const input = createReadStream(file);
  const text = input.on("error", err => text.destroy(err)).pipe(createGunzip()).setEncoding("utf8");
  let rest = "";
  const chunks: AsyncIterable<unknown> = text;
  for await (const chunk of chunks) {
    const parts = `${rest}${textFrom(chunk)}`.split("\n");
    rest = parts.pop() ?? "";
    yield* parts;
  }
  if (rest) yield rest;
}

function countsOf(value: unknown): Record<string, number> {
  return Object.fromEntries(Object.entries(recordOf(value)).map(([name, count]) => [name, numberFrom(count)]));
}

async function* readBackup(file: string): AsyncGenerator<BackupRecord> {
  let headerSeen = false;
  for await (const line of linesOf(file)) {
    const entry: unknown = EJSON.parse(line, { relaxed: false });
    const record = recordOf(entry);
    if (!headerSeen) {
      if (numberFrom(record.format) !== FORMAT_VERSION) throw new Error("Fisierul nu este o copie a bazei de date facuta de bot sau are alt format");
      headerSeen = true;
      yield { type: "header", createdAt: new Date(textOf(record.createdAt)) };
    } else if (isRecord(record.document)) {
      yield { type: "document", collection: textOf(record.collection), document: record.document };
    } else {
      yield { type: "footer", collections: countsOf(record.collections) };
    }
  }
}

export async function verifyBackup(file: string): Promise<BackupSummary> {
  const counted: Record<string, number> = {};
  let createdAt: Date | null = null;
  let declared: Record<string, number> | null = null;
  for await (const record of readBackup(file)) {
    if (declared) throw new Error("Copia are date dupa sfarsitul declarat");
    if (record.type === "header") createdAt = record.createdAt;
    else if (record.type === "footer") declared = record.collections;
    else counted[record.collection] = (counted[record.collection] ?? 0) + 1;
  }
  if (!createdAt || !declared) throw new Error("Copia este incompleta: ii lipseste sfarsitul");
  for (const [name, count] of Object.entries(declared)) {
    if ((counted[name] ?? 0) !== count) throw new Error(`Copia este incompleta: ${name} are ${counted[name] ?? 0} din ${count} documente`);
  }
  return { file, createdAt, collections: declared };
}

export class DatabaseNotEmptyError extends Error {
  constructor(collections: readonly string[]) {
    super(`Baza tinta are deja date in: ${collections.join(", ")}`);
    this.name = "DatabaseNotEmptyError";
  }
}

export async function restoreDatabaseBackup(target: RestoreTarget, file: string, options: { replace: boolean }): Promise<BackupSummary> {
  const summary = await verifyBackup(file);
  const names = Object.keys(summary.collections);
  if (!options.replace) {
    const filled: string[] = [];
    for (const name of names) if (await target.collection(name).countDocuments() > 0) filled.push(name);
    if (filled.length) throw new DatabaseNotEmptyError(filled);
  }
  for (const name of [...names, ...NOT_RESTORABLE]) await target.collection(name).deleteMany({});
  let current = "";
  let batch: Record<string, unknown>[] = [];
  async function flush(): Promise<void> {
    if (batch.length) await target.collection(current).insertMany(batch, { ordered: false });
    batch = [];
  }
  for await (const record of readBackup(file)) {
    if (record.type !== "document") continue;
    if (record.collection !== current || batch.length >= RESTORE_BATCH) await flush();
    current = record.collection;
    batch.push(record.document);
  }
  await flush();
  return summary;
}

interface DailyBackupDeps {
  source: () => BackupSource;
  directory: string;
  keep: number;
  logger: LoggerFunction;
  now?: () => Date;
}

const BACKUP_PERIOD_MS = 24 * 60 * 60 * 1000;

export function createDailyDatabaseBackup({ source, directory, keep, logger, now = dateNow }: DailyBackupDeps) {
  return async function backUpIfDue(signal?: AbortSignal): Promise<void> {
    const startedAt = now();
    const [latest] = await listBackups(directory);
    if (latest && startedAt.getTime() - latest.createdAt.getTime() < BACKUP_PERIOD_MS) return;
    const written = await writeDatabaseBackup(source(), directory, startedAt, signal);
    const { collections } = await verifyBackup(written.file).catch(async (err: unknown) => {
      await rm(written.file, { force: true });
      throw err;
    });
    const removed = await pruneBackups(directory, keep);
    logger("INFO", "DATABASE_BACKUP", "Copia zilnica a bazei de date a fost salvata si verificata", {
      fisier: written.file,
      documente: Object.values(collections).reduce((total, count) => total + count, 0),
      copiiVechiSterse: removed.length
    });
  };
}
