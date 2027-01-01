import { createIngressActivityTracker } from "../../app/lifecycle/ingressActivityTracker.js";
import test from "node:test";
import { moduleContext } from "../moduleContextStub.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import assert from "node:assert/strict";
import { handledCommandError, refusedCommand } from "../../features/admin-access/commandOutcome.js";
import { createMetrics } from "../../app/health/metrics.js";
import { registerDiscordEvents } from "../../app/lifecycle/events.js";
import type { BotMetrics } from "../../app/health/metricsTypes.js";
import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";
import type { LifecycleDiscordInteraction } from "../../app/lifecycle/lifecycleContracts.js";
import { errorMessage } from "../../shared/errors.js";

process.env.MONGO_URI ||= "mongodb://localhost:27017/discord-patch-bot-test";
process.env.DISCORD_TOKEN ||= "test_discord_token";
process.env.DISCORD_CLIENT_ID ||= "test_discord_client_id";

function makeHarness(handleInteraction: (interaction: unknown) => Promise<unknown> | unknown) {
  const metrics: BotMetrics = createMetrics();
  const { client, emit } = recordingLifecycleClient();
  registerDiscordEvents({
    role: "all",
    moderationLifecycleRuntime: { cleanupExpired: async () => undefined },
    eventModules: [],
    ingress: createIngressActivityTracker(),
    isShuttingDown: () => false,
    client,
    logger: () => undefined,
    metrics: createMetricRecorders(metrics),
    commands: {
      registerSlashCommands: async () => undefined,
      handleInteraction: (interaction) => handleInteraction(interaction),
      canSendEmbeds: () => true
    },
    env: testRuntimeEnv({ DISCORD_TOKEN: "t", DISCORD_CLIENT_ID: "c" }),
    adminAlert: async () => undefined,
    requestContext: { run: <T>(_store: { requestId: string }, cb: () => T) => cb() },
    games: [],
    crypto: { randomBytes: () => Buffer.from("abcdef") },
    errorMessage: (err: unknown) => errorMessage(err),
    errorDetail: (err: unknown) => errorMessage(err),
    startHousekeeping: () => undefined,
    scheduleNextCron: () => undefined
  });
  return {
    metrics,
    fire: async (interaction: Record<string, unknown>) => {
      await emit("interactionCreate", moduleContext<LifecycleDiscordInteraction>(interaction));
    }
  };
}

function chatCommand(name: string) {
  return {
    isChatInputCommand: () => true,
    isRepliable: () => true,
    commandName: name,
    deferred: false,
    replied: false,
    reply: async () => undefined
  };
}

test("metrici comenzi: fiecare interactiune chat-input incrementeaza runs + durata per comanda (R9 #6)", async () => {
  const { metrics, fire } = makeHarness(async () => undefined);
  await fire(chatCommand("ping"));
  await fire(chatCommand("ping"));
  await fire(chatCommand("help"));
  assert.deepEqual(metrics.commandRuns, { ping: 2, help: 1 });
  assert.deepEqual(metrics.commandErrors, {});
  assert.ok(typeof metrics.commandDurationMsTotal.ping === "number" && metrics.commandDurationMsTotal.ping >= 0, "durata totala per comanda e acumulata");
});

test("metrici comenzi: eroarea scapata la top-level incrementeaza errors, iar runs numara si esecul", async () => {
  const { metrics, fire } = makeHarness(async () => { throw new Error("boom"); });
  await fire(chatCommand("backup"));
  assert.deepEqual(metrics.commandRuns, { backup: 1 });
  assert.deepEqual(metrics.commandErrors, { backup: 1 });
});

test("metrici comenzi: o eroare prinsa de handler se numara ca esec, chiar daca membrul a primit raspuns", async () => {
  const { metrics, fire } = makeHarness(async () => handledCommandError("Mongo indisponibil"));
  await fire(chatCommand("latest"));
  await fire({ isChatInputCommand: () => false, isRepliable: () => false, commandName: "latest" });
  assert.deepEqual(metrics.commandRuns, { latest: 1 });
  assert.deepEqual(metrics.commandErrors, { latest: 1 });
});

test("metrici comenzi: o valoare refuzata nu este numarata ca eroare a botului", async () => {
  const { metrics, fire } = makeHarness(async () => refusedCommand("pragul nu e valid"));
  await fire(chatCommand("set"));
  assert.deepEqual(metrics.commandRuns, { set: 1 });
  assert.deepEqual(metrics.commandErrors, {});
});

test("metrici comenzi: interactiunile non-chat (autocomplete/modal) nu ating metricile de comenzi", async () => {
  const { metrics, fire } = makeHarness(async () => undefined);
  await fire({ isChatInputCommand: () => false, isRepliable: () => false, commandName: "ping" });
  await fire({ isRepliable: () => false });
  assert.deepEqual(metrics.commandRuns, {});
  assert.deepEqual(metrics.commandErrors, {});
  assert.deepEqual(metrics.commandDurationMsTotal, {});
});
