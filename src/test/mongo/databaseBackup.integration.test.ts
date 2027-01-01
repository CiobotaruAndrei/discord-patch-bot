import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import mongoose from "mongoose";
import {
  createDailyDatabaseBackup, DatabaseNotEmptyError, listBackups, pruneBackups, restoreDatabaseBackup, verifyBackup, writeDatabaseBackup
} from "../../infra/mongo/databaseBackup.js";
import { parseRestoreRequest } from "../../scripts/restoreDatabaseBackup.js";
import { itemAt } from "../itemAt.js";

const uri = process.env.MONGO_TEST_URI || "mongodb://127.0.0.1:27017";
const { Long, ObjectId } = mongoose.mongo;
const silent = (): void => undefined;

async function withDatabases(run: (source: mongoose.mongo.Db, target: mongoose.mongo.Db, directory: string) => Promise<void>, skip: (reason: string) => void): Promise<void> {
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 1500 });
  try {
    await client.connect();
  } catch {
    await client.close();
    skip("MongoDB local indisponibil");
    return;
  }
  const suffix = `${process.pid}-${Date.now()}`;
  const source = client.db(`itest-backup-src-${suffix}`);
  const target = client.db(`itest-backup-dst-${suffix}`);
  const directory = await mkdtemp(path.join(tmpdir(), "copie-baza-"));
  try {
    await run(source, target, directory);
  } finally {
    await source.dropDatabase();
    await target.dropDatabase();
    await client.close();
    await rm(directory, { recursive: true, force: true });
  }
}

async function seed(source: mongoose.mongo.Db): Promise<void> {
  await source.collection<{ _id: string } & Record<string, unknown>>("guilds").insertMany([
    { _id: "100000000000000001", subscribed: true, pendingUpdates: { cs2: [{ title: "diacritice ăîșț\nși rând nou" }] }, since: new Date("2026-01-02T03:04:05.678Z") },
    { _id: "100000000000000002", enabledGames: [], none: null }
  ]);
  await source.collection("guildSeenUpdates").insertMany(
    Array.from({ length: 1203 }, (_, index) => ({ _id: new ObjectId(), guildId: "100000000000000001", index, big: Long.fromString("9007199254740993") }))
  );
  await source.collection("joblocks").insertOne({ token: "vechi" });
  await source.collection("notificationOutbox").insertOne({ payload: "deja trimis" });
}

const raw = { promoteValues: false } as const;

test("o copie restaurata intr-o baza goala are exact aceleasi documente si tipuri", async t => {
  await withDatabases(async (source, target, directory) => {
    await seed(source);
    const { file } = await writeDatabaseBackup(source, directory, new Date("2026-12-28T04:00:00Z"));
    const summary = await restoreDatabaseBackup(target, file, { replace: false });
    assert.deepEqual(summary.collections, { guildSeenUpdates: 1203, guilds: 2 });
    for (const name of ["guilds", "guildSeenUpdates"]) {
      assert.deepEqual(
        await target.collection(name).find({}, raw).sort({ _id: 1 }).toArray(),
        await source.collection(name).find({}, raw).sort({ _id: 1 }).toArray()
      );
    }
    assert.equal(await target.collection("notificationOutbox").countDocuments(), 0, "mesajele din coada nu se retrimit dupa restaurare");
    assert.equal(await target.collection("joblocks").countDocuments(), 0, "un lacat vechi ar bloca joburile dupa restaurare");
  }, reason => t.skip(reason));
});

test("restaurarea refuza o baza cu date si le inlocuieste doar cand i se cere", async t => {
  await withDatabases(async (source, target, directory) => {
    await seed(source);
    const { file } = await writeDatabaseBackup(source, directory, new Date());
    await target.collection("guilds").insertOne({ nume: "existent" });
    await assert.rejects(restoreDatabaseBackup(target, file, { replace: false }), DatabaseNotEmptyError);
    assert.equal(await target.collection("guilds").countDocuments({ nume: "existent" }), 1);
    assert.equal(await target.collection("guildSeenUpdates").countDocuments(), 0);
    await restoreDatabaseBackup(target, file, { replace: true });
    assert.equal(await target.collection("guilds").countDocuments({ nume: "existent" }), 0);
    assert.equal(await target.collection("guilds").countDocuments(), 2);
  }, reason => t.skip(reason));
});

test("o copie taiata sau modificata este respinsa inainte ca baza tinta sa fie atinsa", async t => {
  await withDatabases(async (source, target, directory) => {
    await seed(source);
    const { file } = await writeDatabaseBackup(source, directory, new Date());
    const whole = await readFile(file);
    const lines = gunzipSync(whole).toString("utf8").trimEnd().split("\n");
    await target.collection("guilds").insertOne({ nume: "existent" });
    const damaged: Record<string, Buffer> = {
      "arhiva taiata": whole.subarray(0, whole.length - 40),
      "fara sfarsit": gzipSync(lines.slice(0, -1).join("\n")),
      "document lipsa": gzipSync([...lines.slice(0, 3), ...lines.slice(4)].join("\n")),
      "alt fisier": gzipSync("{\"a\":1}")
    };
    for (const [name, content] of Object.entries(damaged)) {
      await writeFile(file, content);
      await assert.rejects(restoreDatabaseBackup(target, file, { replace: true }), name);
      assert.equal(await target.collection("guilds").countDocuments({ nume: "existent" }), 1, name);
    }
  }, reason => t.skip(reason));
});

test("copia se face o data pe zi, tine minte copiile dintre reporniri si pastreaza doar ultimele", async t => {
  await withDatabases(async (source, _target, directory) => {
    await seed(source);
    let clock = Date.parse("2026-12-01T04:00:00Z");
    const daily = () => createDailyDatabaseBackup({ source: () => source, directory, keep: 2, logger: silent, now: () => new Date(clock) });
    await daily()();
    clock += 23 * 3_600_000;
    await daily()();
    assert.equal((await listBackups(directory)).length, 1);
    for (let day = 0; day < 3; day++) {
      clock += 24 * 3_600_000;
      await daily()();
    }
    const kept = await listBackups(directory);
    assert.deepEqual(kept.map(entry => entry.createdAt.toISOString()), ["2026-12-05T03:00:00.000Z", "2026-12-04T03:00:00.000Z"]);
    await verifyBackup(itemAt(kept, 0).file);
  }, reason => t.skip(reason));
});

test("o copie intrerupta nu lasa in urma un fisier care pare bun", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "copie-baza-"));
  try {
    const failing = {
      databaseName: "x",
      listCollections: () => ({ toArray: async () => [{ name: "guilds" }] }),
      collection: () => ({ find: () => (async function* () { yield { _id: 1 }; throw new Error("conexiune pierduta"); })() })
    };
    await assert.rejects(writeDatabaseBackup(failing, directory, new Date()), /conexiune pierduta/);
    assert.deepEqual(await readdir(directory), []);
    await appendFile(path.join(directory, "notite.txt"), "ale mele");
    await appendFile(path.join(directory, "baza-2026-01-01T00-00-00.ndjson.gz.1.partial"), "abandonat");
    await pruneBackups(directory, 1);
    assert.deepEqual(await readdir(directory), ["notite.txt"], "curatarea atinge doar fisierele botului");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("comanda de restaurare cere un singur fisier si o optiune cunoscuta", () => {
  assert.deepEqual(parseRestoreRequest(["a.gz"]), { file: "a.gz", mode: "restore" });
  assert.deepEqual(parseRestoreRequest(["a.gz", "--verify"]), { file: "a.gz", mode: "verify" });
  assert.deepEqual(parseRestoreRequest(["--replace", "a.gz"]), { file: "a.gz", mode: "replace" });
  for (const args of [[], ["a", "b"], ["a", "--force"], ["a", "--verify", "--replace"]]) assert.throws(() => parseRestoreRequest(args), /Folosire/);
});
