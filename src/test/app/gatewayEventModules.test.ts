import { handledChangesInMemory } from "../security/handledChangesInMemory.js";
import { createObservedStructureChanges } from "../../app/runtime/observedStructureChanges.js";
import test from "node:test";
import { ignoredPermittedChanges } from "../permittedChangesStub.js";
import assert from "node:assert/strict";

import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";
import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { returningMemberTimeoutEvents } from "../../app/lifecycle/gatewayEvents/returningMemberTimeoutEvents.js";
import { serverEventLogEvents } from "../../app/lifecycle/gatewayEvents/serverEventLogEvents.js";
import { webhookGuardEvents } from "../../app/lifecycle/gatewayEvents/webhookGuardEvents.js";
import { createGuildEventFeed } from "../../app/lifecycle/guildEventFeed.js";
import { adProtectionEvents } from "../../app/lifecycle/gatewayEvents/adProtectionEvents.js";
import { antiRaidEvents } from "../../app/lifecycle/gatewayEvents/antiRaidEvents.js";
import { protectedResourceEvents } from "../../app/lifecycle/gatewayEvents/protectedResourceEvents.js";
import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import type { IncomingMessage } from "../../shared/incomingMessage.js";
import { moduleContext } from "../moduleContextStub.js";
import type { GatewayEventModule } from "../../app/lifecycle/gatewayEvents/gatewayEventModule.js";

const permissions = { has: () => false };

function start(module: GatewayEventModule) {
  const { client, emit } = recordingLifecycleClient();
  const metrics = createMetrics();
  const tracked: string[] = [];
  const logged: string[] = [];
  const alerts: Array<{ kind: string; guildId: string | undefined }> = [];
  const readers: Array<(message: IncomingMessage, change: "created" | "edited") => void> = [];
  module.register({
    guildEvents: createGuildEventFeed(client),
    messages: { subscribe: reader => { readers.push(reader); } },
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
  const post = (message: Record<string, unknown>): void => { for (const read of readers) read(moduleContext<IncomingMessage>(message), "created"); };
  return { emit, post, metrics, tracked, logged, alerts };
}

async function settle(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve));
}

test("protectia webhook-urilor isi asculta singura evenimentele, iar esecul ei ajunge la serverul afectat", async () => {
  const run = start(webhookGuardEvents({
    handleWebhookUpdate: async () => { throw new Error("Discord indisponibil"); },
    handleChannelCreate: async () => undefined,
    captureBaseline: async () => true,
    reviewMissedChanges: async () => true
  }));

  await run.emit("webhooksUpdate", { id: "c1", guild: { id: "g1" } });
  await run.emit("channelCreate", { id: "c2", guild: { id: "g1" } });
  await settle();

  assert.deepEqual(run.tracked, ["webhookGuard", "webhookGuard"]);
  assert.deepEqual(run.alerts, [{ kind: "security:webhook-guard", guildId: "g1" }]);
  assert.equal(run.metrics.securityRuntimeErrors, 1);
});

test("esecul oricarei protectii este contorizat, scris in loguri si anuntat pe serverul afectat", async () => {
  const failing = async (): Promise<never> => { throw new Error("Mongo indisponibil"); };
  const message = { guildId: "g1", authorId: "u1", authorTag: "u1", channelId: "c1", text: "salut", bot: false, mentionCount: 0, attachments: [] };
  const own = createOwnStructureChanges();
  const modules: Array<[string, string, GatewayEventModule]> = [
    ["PROTECTED_RESOURCE", "security:protected-resource", protectedResourceEvents(moduleContext<Parameters<typeof protectedResourceEvents>[0]>({ handleResourceDelete: failing }), handledChangesInMemory(), own)],
    ["ANTI_RAID", "security:anti-raid", antiRaidEvents(moduleContext<Parameters<typeof antiRaidEvents>[0]>({ observeMessage: failing, noteStructureChange: () => undefined }), { handleStructureChange: failing, reviewMissedChange: failing }, own, ignoredPermittedChanges, createObservedStructureChanges(), handledChangesInMemory())],
    ["AD_PROTECTION", "security:ad-protection", adProtectionEvents(moduleContext<Parameters<typeof adProtectionEvents>[0]>({ handleMessage: failing }))]
  ];
  for (const [scope, kind, module] of modules) {
    const run = start(module);
    if (scope === "AD_PROTECTION") run.post(message);
    else await run.emit("roleDelete", { id: "r1", guild: { id: "g1" }, permissions });
    await settle();
    assert.deepEqual([run.logged, run.alerts, run.metrics.securityRuntimeErrors], [[scope], [{ kind, guildId: "g1" }], 1]);
  }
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
  await run.emit("roleCreate", { id: "r1", guild, permissions });
  await run.emit("roleDelete", { id: "r1", guild, permissions });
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
