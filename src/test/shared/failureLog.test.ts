import test from "node:test";
import assert from "node:assert/strict";

import { createFailureLog } from "../../shared/failureLog.js";

function recorded() {
  const lines: unknown[][] = [];
  const failures = createFailureLog((...line) => { lines.push(line); }, "PROBA");
  return { lines, failures };
}

test("operatia esuata continua cu valoarea de rezerva, iar jurnalul spune care, unde si de ce", async () => {
  const { lines, failures } = recorded();
  const value = await Promise.reject(new Error("baza de date nu raspunde")).catch(failures.instead("snapshots.read", null, "g1"));
  assert.equal(value, null);
  assert.deepEqual(lines, [[
    "WARN", "PROBA", "O operatie a esuat; se continua fara rezultatul ei",
    { operation: "snapshots.read", guildId: "g1", error: "baza de date nu raspunde" }
  ]]);
});

test("raspunsurile obisnuite ale Discord raman doar in jurnalul detaliat", () => {
  const { lines, failures } = recorded();
  failures.note("message.delete", Object.assign(new Error("Unknown Message"), { code: 10008 }));
  failures.note("message.delete", Object.assign(new Error("Missing Permissions"), { code: 50013 }));
  assert.deepEqual(lines.map(([level]) => level), ["DEBUG", "WARN"]);
});

test("o eroare fara mesaj este descrisa prin numele si raspunsul ei", () => {
  const { lines, failures } = recorded();
  failures.note("guild.alertOwner", Object.assign(new Error(""), { name: "HTTPError", status: 503 }));
  assert.deepEqual(lines[0]?.[3], { operation: "guild.alertOwner", error: "HTTPError 503" });
});

test("fara jurnal valoarea de rezerva se intoarce la fel", () => {
  assert.equal(createFailureLog(undefined, "PROBA").instead("citire", 7)(new Error("x")), 7);
});
