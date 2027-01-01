import { createIngressActivityTracker } from "../../app/lifecycle/ingressActivityTracker.js";
import test from "node:test";
import assert from "node:assert/strict";

import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { registerDiscordEvents } from "../../app/lifecycle/events.js";
import { adProtectionEvents } from "../../app/lifecycle/gatewayEvents/adProtectionEvents.js";
import { securityEvents } from "../../app/lifecycle/gatewayEvents/securityEvents.js";
import type { AdMessage } from "../../features/ad-protection/adProtectionRuntime.js";
import { itemAt } from "../itemAt.js";
import { errorMessage } from "../../shared/errors.js";

function harness() {
  const { client, emit } = recordingLifecycleClient();
  const scanned: string[] = [];
  const ads: AdMessage[] = [];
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
    adminAlert: async () => undefined,
    requestContext: { run: <T>(_store: { requestId: string }, cb: () => T) => cb() },
    games: [],
    crypto: { randomBytes: () => Buffer.from("abcdef") },
    errorMessage: (err: unknown) => errorMessage(err),
    errorDetail: (err: unknown) => errorMessage(err),
    eventModules: [securityEvents({
      handleGuildMemberAdd: async () => undefined,
      handleMessage: async message => { scanned.push(message.text); },
      handleChannelDelete: async () => undefined
    }), adProtectionEvents({
      handleMessage: async message => { ads.push(message); return { kind: "not-an-ad" as const }; }
    })]
  });
  const post = (content: string, bot = false) => ({ guild: { id: "g1" }, author: { id: "u1", bot }, channel: { id: "c1" }, content });
  return { emit, scanned, ads, post };
}

test("un mesaj nevinovat editat intr-o reclama trece din nou prin ambele protectii", async () => {
  const { emit, scanned, ads, post } = harness();
  await emit("messageUpdate", post("salut"), post("discord.gg/abcd"));
  assert.deepEqual(scanned, ["discord.gg/abcd"]);
  assert.deepEqual(ads.map(entry => entry.content), ["discord.gg/abcd"]);
  assert.equal(itemAt(ads, 0).channelId, "c1");
});

test("editarea unui mesaj necunoscut din cache este verificata, dar simpla previzualizare a unui link nu", async () => {
  const { emit, scanned, ads, post } = harness();
  const uncached = { partial: true, guild: { id: "g1" }, channel: { id: "c1" }, content: null };
  await emit("messageUpdate", uncached, { ...post("discord.gg/abcd"), editedTimestamp: null });
  assert.deepEqual(scanned, []);
  await emit("messageUpdate", uncached, { ...post("discord.gg/abcd"), editedTimestamp: Date.now() });
  assert.deepEqual(scanned, ["discord.gg/abcd"]);
  assert.equal(ads.length, 1);
});

test("fixarea unui mesaj vechi, editat candva si iesit din cache, nu il trece din nou prin protectii", async () => {
  const { emit, scanned, ads, post } = harness();
  const uncached = { partial: true, guild: { id: "g1" }, channel: { id: "c1" }, content: null };
  await emit("messageUpdate", uncached, { ...post("discord.gg/abcd"), editedTimestamp: Date.now() - 24 * 60 * 60_000 });
  assert.deepEqual([scanned, ads], [[], []]);
});

test("actualizarile fara text schimbat (previzualizarea unui link) si editarile botilor nu consuma alta tentativa", async () => {
  const { emit, scanned, ads, post } = harness();
  await emit("messageUpdate", post("discord.gg/abcd"), post("discord.gg/abcd"));
  await emit("messageUpdate", post("progres 1%", true), post("progres 2%", true));
  assert.deepEqual(scanned, []);
  assert.deepEqual(ads, []);
});
