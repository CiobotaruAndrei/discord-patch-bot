import test from "node:test";
import assert from "node:assert/strict";

import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";
import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { returningMemberTimeoutEvents } from "../../app/lifecycle/gatewayEvents/returningMemberTimeoutEvents.js";
import { serverEventLogEvents } from "../../app/lifecycle/gatewayEvents/serverEventLogEvents.js";
import { webhookGuardEvents } from "../../app/lifecycle/gatewayEvents/webhookGuardEvents.js";
import { createGuildEventFeed } from "../../app/lifecycle/guildEventFeed.js";
import type { GatewayEventModule } from "../../app/lifecycle/gatewayEvents/gatewayEventModule.js";

function start(module: GatewayEventModule) {
  const { client, emit } = recordingLifecycleClient();
  const metrics = createMetrics();
  const tracked: string[] = [];
  const logged: string[] = [];
  const alerts: Array<{ kind: string; guildId: string | undefined }> = [];
  module.register({
    guildEvents: createGuildEventFeed(client),
    messages: { subscribe: () => undefined },
    logger: (_level, context) => { logged.push(context); },
    adminAlert: async (kind, _title, _body, guildId) => { alerts.push({ kind, guildId }); },
    security: createMetricRecorders(metrics).security,
    errorMessage: String,
    errorDetail: String,
    track: (label, work) => {
      tracked.push(label);
      return work;
    }
  });
  return { emit, metrics, tracked, logged, alerts };
}

async function settle(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve));
}

test("protectia webhook-urilor isi asculta singura evenimentele, iar esecul ei ajunge la serverul afectat", async () => {
  const run = start(webhookGuardEvents({
    handleWebhookUpdate: async () => { throw new Error("Discord indisponibil"); },
    handleChannelCreate: async () => undefined,
    captureBaseline: async () => true
  }));

  await run.emit("webhooksUpdate", { id: "c1", guild: { id: "g1" } });
  await run.emit("channelCreate", { id: "c2", guild: { id: "g1" } });
  await settle();

  assert.deepEqual(run.tracked, ["webhookGuard", "webhookGuard"]);
  assert.deepEqual(run.alerts, [{ kind: "security:webhook-guard", guildId: "g1" }]);
  assert.equal(run.metrics.securityRuntimeErrors, 1);
});

test("timeout-ul unui membru revenit nu opreste celelalte evenimente cand esueaza", async () => {
  const seen: unknown[] = [];
  const run = start(returningMemberTimeoutEvents({
    handleGuildMemberAdd: async member => {
      seen.push(member);
      throw new Error("Mongo indisponibil");
    }
  }));
  const member = { id: "u1", guild: { id: "g1" } };
  await run.emit("guildMemberAdd", member);
  await settle();

  assert.deepEqual(seen, [member]);
  assert.deepEqual(run.tracked, ["returningMemberTimeout"]);
});

test("jurnalul serverului inregistreaza fiecare eveniment si logheaza esecul fara alerta", async () => {
  const handled: string[] = [];
  const note = (name: string) => async () => { handled.push(name); };
  const run = start(serverEventLogEvents({
    handleGuildMemberAdd: note("member-add"),
    handleChannelCreate: note("channel-create"),
    handleChannelDelete: note("channel-delete"),
    handleRoleCreate: note("role-create"),
    handleRoleDelete: note("role-delete"),
    handleGuildBanAdd: async () => { throw new Error("Mongo indisponibil"); },
    handleGuildBanRemove: note("ban-remove"),
    handleGuildMemberRemove: note("member-remove"),
    handleGuildMemberTimeout: note("member-timeout")
  }));
  const guild = { id: "g1" };
  await run.emit("guildMemberAdd", { id: "u1", guild });
  await run.emit("channelCreate", { id: "c1", guild });
  await run.emit("channelDelete", { id: "c1", guild });
  await run.emit("roleCreate", { id: "r1", guild });
  await run.emit("roleDelete", { id: "r1", guild });
  await run.emit("guildBanAdd", { id: "u1", guild });
  await run.emit("guildBanRemove", { id: "u1", guild });
  await run.emit("guildMemberRemove", { id: "u1", guild });
  await run.emit("guildMemberUpdate", { id: "u1", guild }, { id: "u1", guild });
  await settle();

  assert.deepEqual(handled, [
    "member-add", "channel-create", "channel-delete", "role-create", "role-delete", "ban-remove", "member-remove", "member-timeout"
  ]);
  assert.equal(run.tracked.length, 9);
  assert.deepEqual(run.logged, ["SERVER_EVENT_LOG"]);
  assert.deepEqual(run.alerts, []);
});
