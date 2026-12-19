import test from "node:test";
import assert from "node:assert/strict";

import { __testing as inspectorTesting, createNativeInspectorClient } from "../features/command-security/threat-inspection/nativeInspectorProcess.js";
import { DEFAULT_INSPECTION_LIMITS } from "../features/command-security/threat-inspection/passiveArchiveInspection.js";
import { deliverAuditBatches } from "../features/admin-records/auditLogBatchDelivery.js";
import { numericPrice } from "../features/command-handlers/gameInfoEmbedPrimitives.js";

test("FrameReader respinge buffer stdout peste limita, text prea lung si semnatura ready invalida", () => {
  const reader = new inspectorTesting.FrameReader();
  assert.throws(() => reader.append(Buffer.alloc(16 * 1024 * 1024 + 1)));

  const badMagic = new inspectorTesting.FrameReader();
  badMagic.append(Buffer.from("XXXXX"));
  assert.throws(() => badMagic.readReady());
});

test("nativeInspectorProcess opreste repornirile dupa maxRestarts si nu lasa apeluri agatate la stop", async () => {
  let spawns = 0;
  const inspector = createNativeInspectorClient({
    binaryPath: "/fake/inspector",
    maxRestarts: 0,
    requestTimeoutMs: 50,
    spawnProcess: () => {
      spawns += 1;
      return {
        stdout: {
          on: () => undefined,
          removeAllListeners: () => undefined
        },
        stderr: {
          on: () => undefined,
          removeAllListeners: () => undefined
        },
        stdin: {
          write: () => undefined,
          on: () => undefined,
          removeAllListeners: () => undefined
        },
        on: () => undefined,
        removeAllListeners: () => undefined,
        kill: () => undefined
      };
    }
  });

  const pending = inspector.inspect(Buffer.from("abc"), "a.txt", "text/plain", "fast", DEFAULT_INSPECTION_LIMITS);
  inspector.stop();
  const outcome = await pending;
  assert.equal(outcome.report, null);
  assert.ok(outcome.failure.length > 0);
  assert.equal(spawns, 1);
});

test("deliverAuditBatches apeleaza onCompleted si raporteaza isActive false cand nu mai are pagini", async () => {
  let completed = 0;
  const delivery = await deliverAuditBatches({
    header: "Test",
    batchSize: 5,
    maxBatches: 3,
    intervalMs: 1000,
    fetchPage: async () => ({ rendered: "linie", visibleCount: 1, hasMore: false }),
    sendInitial: async () => undefined,
    sendFollowUp: async () => undefined,
    schedule: () => ({ cancel: () => undefined }),
    onStopped: () => undefined,
    onCompleted: () => { completed += 1; }
  }, 0);
  assert.equal(completed, 1);
  assert.equal(delivery.isActive(), false);
});

test("numericPrice returneaza null pentru siruri goale sau doar spatii", () => {
  assert.equal(numericPrice(""), null);
  assert.equal(numericPrice("   "), null);
  assert.equal(numericPrice("0"), 0);
  assert.equal(numericPrice("12,50"), 12.5);
});
