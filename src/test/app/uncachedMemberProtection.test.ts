import { createIngressActivityTracker } from "../../app/lifecycle/ingressActivityTracker.js";
import test from "node:test";
import assert from "node:assert/strict";

import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { registerDiscordEvents } from "../../app/lifecycle/events.js";
import { permissionDelegationEvents } from "../../app/lifecycle/gatewayEvents/permissionDelegationEvents.js";
import { errorMessage } from "../../shared/errors.js";

test("un membru necunoscut din cache ajunge la protectia de permisiuni, iar esecul ei devine alerta", async () => {
  const { client, emit } = recordingLifecycleClient();
  const checked: Array<string | undefined> = [];
  const alerts: string[] = [];
  registerDiscordEvents({
    startHousekeeping: () => undefined,
    role: "all",
    moderationLifecycleRuntime: { cleanupExpired: async () => undefined },
    ingress: createIngressActivityTracker(),
    isShuttingDown: () => false,
    client,
    logger: () => undefined,
    metrics: createMetricRecorders(createMetrics()),
    commands: { registerSlashCommands: async () => undefined, handleInteraction: async () => undefined, canSendEmbeds: () => true },
    env: testRuntimeEnv({ DISCORD_TOKEN: "t", DISCORD_CLIENT_ID: "c" }),
    adminAlert: async kind => { alerts.push(kind); },
    requestContext: { run: <T>(_store: { requestId: string }, cb: () => T) => cb() },
    games: [],
    crypto: { randomBytes: () => Buffer.from("abcdef") },
    errorMessage: (err: unknown) => errorMessage(err),
    errorDetail: (err: unknown) => errorMessage(err),
    eventModules: [permissionDelegationEvents({
      handleRoleUpdate: async () => undefined,
      handleGuildMemberUpdate: async () => undefined,
      handleGuildMemberAvailable: async member => {
        checked.push(member.id);
        throw new Error("Mongo indisponibil");
      },
      handleRoleCreate: async () => undefined,
      handleChannelUpdate: async () => undefined,
      handleWebhookUpdate: async () => undefined
    })]
  });

  await emit("guildMemberAvailable", { id: "u1", guild: { id: "g1" } });
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(checked, ["u1"]);
  assert.deepEqual(alerts, ["security:member-role-update"]);
});
