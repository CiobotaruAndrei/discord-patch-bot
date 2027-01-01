import test from "node:test";
import { valueAt } from "../recordedValuePath.js";
import assert from "node:assert/strict";

import fs from "fs";
import path from "path";

import { decodeOrThrow, executorsFrom, schemaVersionsFrom } from "../../features/operation-journal/operationCodec.js";
import { entryAt } from "../itemAt.js";

type Map = { alfa: { guildId: string }; beta: { guildId: string } };

function tabel(executedInto: string[]) {
  return {
    alfa: {
      schemaVersion: 2,
      decode: (value: unknown) => {
        const guildId = valueAt(value, "guildId");
        return typeof guildId === "string" ? { guildId } : null;
      },
      execute: async (payload: { guildId: string }) => { executedInto.push(payload.guildId); }
    },
    beta: {
      schemaVersion: 5,
      decode: () => null,
      execute: async () => undefined
    }
  };
}

test("versiunea, decodorul si executorul stau in acelasi obiect", () => {
  const versiuni = schemaVersionsFrom<Map>(tabel([]));
  assert.deepEqual(versiuni, { alfa: 2, beta: 5 },
    "inainte versiunile traiau intr-o harta separata de decodoare; urcata acolo si uitata aici, nimic nu prindea nepotrivirea");
});

test("un payload care nu trece decodorul opreste operatia cu versiunea in mesaj", async () => {
  const executate: string[] = [];
  const executors = executorsFrom<Map>(tabel(executate));

  await assert.rejects(
    entryAt(executors, "beta")({ orice: 1 }, "op-1"),
    /payload invalid pentru operatia 'beta' \(schemaVersion 5\)/,
    "mesajul trebuie sa spuna ce versiune astepta, altfel un payload vechi ramas in jurnal se depaneaza greu"
  );
  assert.deepEqual(executate, [], "executorul nu ruleaza pe un payload pe care nu l-a validat nimeni");
});

test("un payload valid ajunge decodat la executor", async () => {
  const executate: string[] = [];
  const executors = executorsFrom<Map>(tabel(executate));
  await entryAt(executors, "alfa")({ guildId: "g1" }, "op-2");
  assert.deepEqual(executate, ["g1"]);
});
test("decodeOrThrow nu lasa un `null` sa treaca drept payload", () => {
  const codec = tabel([]).beta;
  assert.throws(() => decodeOrThrow("beta", codec, {}), /schemaVersion 5/);
});

test("runtime-ul jurnalului isi deriva executorii si versiunile din codec-uri", () => {
  const runtime = fs.readFileSync(
    path.join(process.cwd(), "features", "operation-journal", "operationJournalRuntime.ts"),
    "utf8"
  );
  assert.match(runtime, /executors: executorsFrom\(codecs\)/, "executorii se deriva, nu se scriu separat");
  assert.match(runtime, /schemaVersions: schemaVersionsFrom\(codecs\)/, "versiunile vin din acelasi tabel ca decodoarele");
  assert.ok(
    !/payload invalid pentru operatia '\$\{/.test(runtime),
    "verificarea payload-ului nu mai e repetata in fiecare executor; traieste o singura data, in codec"
  );
});
