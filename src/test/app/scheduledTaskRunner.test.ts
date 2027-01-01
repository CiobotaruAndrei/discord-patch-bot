import test from "node:test";
import assert from "node:assert/strict";
import { createScheduledTaskRunner } from "../../app/scheduler/scheduledTaskRunner.js";

test("scheduled task runner nu suprapune doua executii", async () => {
  let release = (): void => undefined;
  const first = new Promise<void>(resolve => { release = resolve; });
  const runner = createScheduledTaskRunner({ logger: () => undefined, intervalMs: 1000, task: () => first });
  const active = runner.runNow();
  const skipped = await runner.runNow();
  assert.equal(skipped.status, "skipped");
  release();
  assert.equal((await active).status, "completed");
});

test("scheduled task runner raporteaza erorile fara unhandled rejection", async () => {
  const error = new Error("boom");
  const runner = createScheduledTaskRunner({ logger: () => undefined, intervalMs: 1000, task: async () => { throw error; } });
  const result = await runner.runNow();
  assert.equal(result.status, "failed");
  assert.equal(result.error, error);
});

test("scheduled task runner transmite abort la stop", async () => {
  let observed = false;
  const runner = createScheduledTaskRunner({
    logger: () => undefined,
    intervalMs: 1000,
    task: signal => new Promise<void>(resolve => {
      signal.addEventListener("abort", () => { observed = true; resolve(); }, { once: true });
    })
  });
  const active = runner.runNow();
  await runner.stop();
  await active;
  assert.equal(observed, true);
});

test("scheduled task runner asteapta task-ul activ dupa abort", async () => {
  let release = (): void => undefined;
  let aborted = false;
  const runner = createScheduledTaskRunner({
    logger: () => undefined,
    intervalMs: 1000,
    task: signal => new Promise<void>(resolve => {
      release = resolve;
      signal.addEventListener("abort", () => { aborted = true; }, { once: true });
    })
  });
  const active = runner.runNow();
  let stopped = false;
  const stopping = runner.stop().then(() => { stopped = true; });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(aborted, true);
  assert.equal(stopped, false);
  release();
  await stopping;
  assert.equal((await active).status, "completed");
});

test("scheduled task runner limiteaza asteptarea la shutdown", async () => {
  const runner = createScheduledTaskRunner({
    logger: () => undefined,
    intervalMs: 1000,
    shutdownTimeoutMs: 10,
    task: () => new Promise<void>(() => undefined)
  });
  runner.runInBackground();
  const startedAt = Date.now();
  await runner.stop();
  assert.ok(Date.now() - startedAt < 500);
});

test("o sarcina esuata fara raportare proprie ajunge in log, nu dispare", async () => {
  const logged: string[] = [];
  const runner = createScheduledTaskRunner({
    logger: (level, scope, message) => { logged.push(`${level} ${scope} ${message}`); },
    intervalMs: 1000,
    task: async () => { throw new Error("baza nu raspunde"); }
  });
  await runner.runNow();
  assert.deepEqual(logged, ["ERROR SCHEDULED_TASK O sarcina periodica a esuat"]);
});

test("o raportare care arunca nu lasa o promisiune respinsa fara raspuns", async () => {
  const logged: string[] = [];
  const runner = createScheduledTaskRunner({
    logger: level => { logged.push(level); },
    intervalMs: 1000,
    task: () => undefined,
    onResult: () => { throw new Error("raportarea a esuat"); }
  });
  runner.runInBackground();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(logged, ["WARN"]);
});
