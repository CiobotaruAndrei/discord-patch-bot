import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { attachMongoCommandTimings } from "../../infra/mongo/commandTimings.js";
import type { DurationHistograms } from "../../shared/durationHistogram.js";
import { entryAt } from "../itemAt.js";

interface CommandEventMap {
  commandStarted: [{ requestId: number; commandName: string; command: unknown }];
  commandSucceeded: [{ requestId: number; duration: number }];
  commandFailed: [{ requestId: number; duration: number }];
}

function setup() {
  const client = new EventEmitter<CommandEventMap>();
  const durations: DurationHistograms = {};
  const slow: Array<{ name: string; meta: unknown }> = [];
  attachMongoCommandTimings(client, { durations, reportSlow: (_kind, name, _durationMs, meta) => slow.push({ name, meta }) });
  return { client, durations, slow };
}

test("attachMongoCommandTimings: masoara pe colectie si operatie, inclusiv comenzile esuate", () => {
  const { client, durations } = setup();
  client.emit("commandStarted", { requestId: 1, commandName: "find", command: { find: "guilds", filter: { subscribed: true } } });
  client.emit("commandStarted", { requestId: 2, commandName: "update", command: { update: "guilds", updates: [{ q: { _id: "g1" } }] } });
  client.emit("commandSucceeded", { requestId: 1, duration: 7 });
  client.emit("commandFailed", { requestId: 2, duration: 30 });
  assert.equal(entryAt(durations, "guilds.find").sumMs, 7);
  assert.equal(entryAt(durations, "guilds.update").count, 1);
});

test("attachMongoCommandTimings: raportul de lentoare contine numele campurilor, nu valorile lor", () => {
  const { client, slow } = setup();
  client.emit("commandStarted", { requestId: 1, commandName: "delete", command: { delete: "guilds", deletes: [{ q: { userId: "123456" } }] } });
  client.emit("commandSucceeded", { requestId: 1, duration: 900 });
  assert.deepEqual(slow, [{ name: "guilds.delete", meta: { campuriFiltru: ["userId"] } }]);
});

test("attachMongoCommandTimings: comenzile interne ale driverului nu intra in masuratori", () => {
  const { client, durations } = setup();
  client.emit("commandStarted", { requestId: 1, commandName: "ping", command: { ping: 1 } });
  client.emit("commandSucceeded", { requestId: 1, duration: 1 });
  assert.deepEqual(durations, {});
});
