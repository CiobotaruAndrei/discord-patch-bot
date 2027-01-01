import test from "node:test";
import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import assert from "node:assert/strict";

import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { registerDiscordEvents } from "../../app/lifecycle/events.js";
import { securityEvents } from "../../app/lifecycle/gatewayEvents/securityEvents.js";
import { createIngressActivityTracker } from "../../app/lifecycle/ingressActivityTracker.js";
import { errorMessage } from "../../shared/errors.js";

test("handler-ele de securitate lansate din gateway sunt urmarite pana se termina, ca shutdown-ul sa le astepte (B03)", async () => {
  const { client, emit } = recordingLifecycleClient();
  const ingress = createIngressActivityTracker();
  let release: () => void = () => undefined;
  registerDiscordEvents({
    startHousekeeping: () => undefined,
    role: "all",
    moderationLifecycleRuntime: { cleanupExpired: async () => undefined },
    isShuttingDown: () => false,
    client,
    logger: () => undefined,
    metrics: createMetricRecorders(createMetrics()),
    commands: { registerSlashCommands: async () => undefined, handleInteraction: async () => undefined, canSendEmbeds: () => true },
    env: testRuntimeEnv({ DISCORD_TOKEN: "t", DISCORD_CLIENT_ID: "c" }),
    adminAlert: async () => undefined,
    requestContext: { run: <T>(_store: { requestId: string }, cb: () => T) => cb() },
    games: [],
    crypto: { randomBytes: () => Buffer.from("abcdef") },
    errorMessage: (err: unknown) => errorMessage(err),
    errorDetail: (err: unknown) => errorMessage(err),
    ingress,
    eventModules: [securityEvents({
      handleGuildMemberAdd: async () => undefined,
      handleMessage: () => new Promise<void>(resolve => { release = resolve; }),
      handleChannelDelete: async () => undefined
    })]
  });

  const delivered = emit("messageCreate", { guild: { id: "g1" }, author: { id: "u1" } });

  assert.equal(ingress.activeCount(), 1, "fara urmarire, shutdown-ul ar inchide Mongo sub o verificare de securitate in curs");
  assert.deepEqual(ingress.activeLabels(), ["handleMessageCreate"]);
  release();
  await delivered;
  assert.equal(await ingress.waitForIdle(1_000), true);
});
