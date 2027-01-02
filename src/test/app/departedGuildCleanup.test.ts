import test from "node:test";
import assert from "node:assert/strict";
import { createDepartedGuildCleanup, DEPARTED_GUILD_RETENTION_MS, type DepartedGuildStore } from "../../features/guild-config/departedGuildCleanup.js";
import { createAlertingScheduledTask } from "../../app/scheduler/alertingScheduledTask.js";
import { errorMessage } from "../../shared/errors.js";

const NOW = Date.parse("2026-12-28T00:00:00Z");

function memoryStore(known: string[], departures: Array<[string, Date]> = []) {
  const left = new Map(departures);
  const erased: string[] = [];
  const store: DepartedGuildStore = {
    knownGuildIds: async () => new Set(known),
    departures: async () => new Map(left),
    markDeparted: async (ids, at) => { for (const id of ids) left.set(id, at); },
    forgetDepartures: async ids => { for (const id of ids) left.delete(id); },
    eraseGuild: async id => { erased.push(id); left.delete(id); }
  };
  return { store, left, erased };
}

function cleanupFor(store: DepartedGuildStore, present: string[], options: { ready?: boolean; fetchGuild?: () => Promise<unknown> } = {}) {
  return createDepartedGuildCleanup({
    store,
    client: {
      isReady: () => options.ready ?? true,
      guilds: { cache: { values: () => present.map(id => ({ id })) }, fetch: options.fetchGuild ?? (async () => { throw Object.assign(new Error("Unknown Guild"), { code: 10004 }); }) }
    },
    logger: () => undefined,
    now: () => new Date(NOW)
  });
}

const expired = new Date(NOW - DEPARTED_GUILD_RETENTION_MS);

test("un server care readauga botul in cele 30 de zile isi pastreaza datele si numaratoarea o ia de la capat", async () => {
  const { store, left, erased } = memoryStore(["revenit"], [["revenit", expired]]);
  await cleanupFor(store, ["revenit"])();
  assert.deepEqual([...left.keys()], []);
  assert.deepEqual(erased, []);
});

test("cat timp botul nu este conectat sau nu vede niciun server, nimeni nu este considerat plecat", async () => {
  for (const [present, ready] of [[["a"], false], [[], true]] as const) {
    const { store, left, erased } = memoryStore(["a", "b"], [["c", expired]]);
    await cleanupFor(store, [...present], { ready })();
    assert.deepEqual([...left.keys()], ["c"]);
    assert.deepEqual(erased, []);
  }
});

test("datele nu se sterg daca Discord confirma ca botul este inca pe server", async () => {
  const { store, left, erased } = memoryStore(["a"], [["b", expired]]);
  await cleanupFor(store, ["a"], { fetchGuild: async () => ({ id: "b" }) })();
  assert.deepEqual(erased, []);
  assert.deepEqual([...left.keys()], []);
});

test("o sarcina programata care esueaza repetat anunta adminii o data la trei esecuri", async () => {
  const alerts: string[] = [];
  const counts = { ran: 0, failed: 0 };
  let broken = true;
  const task = createAlertingScheduledTask({
    intervalMs: 1000,
    task: async () => { if (broken) throw new Error("disc plin"); },
    metrics: { ran: () => { counts.ran++; }, failed: () => { counts.failed++; } },
    logger: () => undefined,
    adminAlert: async (kind, _title, body) => { alerts.push(`${kind}: ${body}`); },
    errorMessage: err => errorMessage(err),
    errorDetail: String,
    logContext: "TEST", failureMessage: "a esuat", alertKind: "guilds:departed-cleanup", alertTitle: "Test"
  });
  await task.runNow();
  await task.runNow();
  assert.deepEqual(alerts, []);
  await task.runNow();
  assert.deepEqual(alerts, ["guilds:departed-cleanup: disc plin"]);
  broken = false;
  await task.runNow();
  assert.deepEqual(counts, { ran: 1, failed: 3 });
});
