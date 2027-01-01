import test from "node:test";
import assert from "node:assert/strict";
import { createSlowOperationLog } from "../../shared/slowOperationLog.js";
import { itemAt } from "../itemAt.js";

test("createSlowOperationLog: scrie doar ce depaseste pragul si nu repeta aceeasi operatie timp de zece minute", () => {
  const messages: string[] = [];
  let now = 0;
  const report = createSlowOperationLog({ logger: (_level, _context, message) => messages.push(message), now: () => now });
  report("mongo", "guilds.find", 249);
  assert.equal(messages.length, 0);
  report("mongo", "guilds.find", 300);
  report("mongo", "guilds.find", 900);
  report("mongo", "guilds.update", 300);
  assert.equal(messages.length, 2);
  assert.match(itemAt(messages, 0), /guilds\.find a durat 300ms/);
  now = 10 * 60_000;
  report("mongo", "guilds.find", 300);
  assert.equal(messages.length, 3);
});
