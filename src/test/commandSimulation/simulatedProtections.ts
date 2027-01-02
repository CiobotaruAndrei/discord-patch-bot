import { callNow } from "../callNow.js";
import { silentFailures } from "../silentFailures.js";
import { randomBytes } from "node:crypto";
import { mock } from "node:test";
import type { Client } from "discord.js";

import type { RaidInterventionSeam } from "../../features/anti-raid/antiRaidInterventionSeam.js";
import type { ProtectionInput } from "../../app/runtime/protections/protectionContext.js";
import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import type { PermissionRequestScope, PermissionRequestType } from "../../features/moderation-guard/permissionRequestTypes.js";
import { dateNow, systemTime } from "../../shared/clock.js";
import type { SimulatedDiscordApi } from "./simulatedDiscordApi.js";
import { SIMULATED_IDS } from "./simulatedGuild.js";
import { startSimulatedProcess } from "./simulatedProcess.js";
import type { SimulatedStructure } from "./simulatedStructure.js";

export interface SimulatedProtections {
  settled: () => Promise<void>;
  finished: () => Promise<void>;
  passTime: (milliseconds: number) => void;
  sweep: () => Promise<void>;
  replaceStopped: () => Promise<void>;
  crashDuring: (answeredRequests: number, work: () => Promise<unknown>) => Promise<void>;
  reviewMissedChanges: () => Promise<void>;
  restart: () => Promise<void>;
  whileStopped: (work: () => void) => Promise<void>;
  forgetApprovals: () => Promise<void>;
  approve: (type: PermissionRequestType, requesterId: string, scope: PermissionRequestScope) => Promise<void>;
}

const TIME_SPEED = 40;
const SHORTEST_WAIT_MS = 300;
const LONGEST_WAIT_MS = 10_000;
const STOPS_WITHIN_MS = 60;
const WAITS_BEFORE_READING = "serverEventLog:member-remove";

export function accelerateTime(): (milliseconds: number) => void {
  const [realNow, realTimeout] = [systemTime.read, setTimeout];
  const startedAt = realNow();
  let passed = 0;
  mock.method(systemTime, "read", () => startedAt + Math.floor((realNow() - startedAt) * TIME_SPEED) + passed);
  mock.method(globalThis, "setTimeout", (callback: (...args: unknown[]) => void, delay = 0, ...args: unknown[]) =>
{
    const timer = realTimeout(callback, delay >= SHORTEST_WAIT_MS && delay <= LONGEST_WAIT_MS ? delay / TIME_SPEED : delay, ...args);
    return delay > LONGEST_WAIT_MS ? timer.unref() : timer;
  });
  return milliseconds => { passed += milliseconds; };
}

export async function startSimulatedProtections(
  client: Client,
  mongo: ProtectionInput["mongo"],
  raidIntervention: RaidInterventionSeam,
  scrapers: ProtectionInput["scrapers"],
  structure: SimulatedStructure,
  passTime: SimulatedProtections["passTime"],
  connection: Pick<SimulatedDiscordApi, "loseConnectionAfter" | "reconnect">
): Promise<SimulatedProtections> {
  const { createGatewayFeatureRuntimes } = await import("../../app/runtime/gatewayFeatureRuntimes.js");
  const { createGuildEventFeed } = await import("../../app/lifecycle/guildEventFeed.js");
  const { createIncomingMessageFeed } = await import("../../app/lifecycle/incomingMessageFeed.js");
  const { createMetricRecorders } = await import("../../app/health/metricRecorders.js");
  const { createMetrics } = await import("../../app/health/metrics.js");
  const { createUntrustedContentInspection } = await import("../../features/threat-inspection/untrustedContentInspection.js");
  const { deliverAuditEntry } = await import("../../shared/auditLogReading.js");
  const { errorDetail, errorMessage } = await import("../../shared/errors.js");

  const running = new Set<Promise<unknown>>();
  const background = new Set<Promise<unknown>>();
  const track = <Result>(label: string, work: Promise<Result>): Promise<Result> => {
    const group = label === WAITS_BEFORE_READING ? background : running;
    const tracked: Promise<unknown> = work.then(() => undefined, () => undefined).finally(() => group.delete(tracked));
    group.add(tracked);
    return work;
  };

  const emit = client.emit;
  mock.method(client, "emit", (...args: unknown[]): unknown => {
    const delivered: unknown = Reflect.apply(emit, client, args);
    if (delivered instanceof Promise) track("livrare", delivered).catch(() => undefined);
    return delivered;
  });

  function startRuntime() {
    const recorders = createMetricRecorders(createMetrics());
    const gateway = createGatewayFeatureRuntimes({
      mongo, client, recorders, scrapers, crypto: { randomBytes },
      inspectContent: createUntrustedContentInspection({ isolated: null, coverageGaps: recorders.coverageGaps }).inspect,
      onThreatDetails: () => undefined,
      onThreatFailure: () => undefined
    });
    raidIntervention.bind(guildId => gateway.antiRaidRuntime.tick(guildId));
    raidIntervention.bindBaseline(guildId => gateway.antiRaidRuntime.captureBaseline(guildId));
    raidIntervention.bindWebhookBaseline(guildId => gateway.startGuarding(guildId));
    const subscriptions: unknown[][] = [];
    const subscribe = client.on;
    const recording = mock.method(client, "on", (...args: unknown[]): unknown => {
      subscriptions.push(args);
      return Reflect.apply(subscribe, client, args);
    });
    client.on("guildAuditLogEntryCreate", (entry, guild) => deliverAuditEntry(guild, entry));
    const messages = createIncomingMessageFeed(client);
    const guildEvents = createGuildEventFeed(client);
    for (const module of gateway.eventModules) {
      module.register({ guildEvents, messages, logger: mongo.logger, adminAlert: mongo.adminAlert, security: recorders.security, errorMessage, errorDetail, track });
    }
    recording.mock.restore();
    return {
      sweep: () => gateway.antiRaidRuntime.sweep(),
      reviewMissedChanges: () => gateway.missedChanges.reviewAll(),
      stop: () => { for (const subscription of subscriptions) callNow(client, "off", ...subscription); }
    };
  }
  let runtime = startRuntime();

  function replaceRuntime(): void {
    runtime.stop();
    runtime = startRuntime();
  }

  const requests = createPermissionRequestRepository(mongo.PermissionRequestModel, silentFailures);

  async function settled(): Promise<void> {
    do {
      await structure.lateDeliveries();
      await Promise.all(running);
    } while (running.size > 0);
  }

  async function replaceStopped(): Promise<void> {
    await new Promise<void>(resolve => setTimeout(resolve, STOPS_WITHIN_MS));
    running.clear();
    background.clear();
    client.rest.handlers.clear();
    replaceRuntime();
  }

  return {
    replaceStopped,
    settled,
    async finished() {
      await settled();
      await Promise.all(background);
    },
    passTime,
    async sweep() {
      await runtime.sweep();
      await settled();
    },
    async crashDuring(answeredRequests, work) {
      const lost = new Promise<void>(resolve => connection.loseConnectionAfter(answeredRequests, resolve));
      const crashing = startSimulatedProcess(() => work().then(settled));
      await Promise.race([lost, crashing.result]);
      crashing.stop();
      connection.reconnect();
      await replaceStopped();
    },
    async reviewMissedChanges() {
      await runtime.reviewMissedChanges();
      await settled();
    },
    async whileStopped(work) {
      await settled();
      runtime.stop();
      work();
      await settled();
      runtime = startRuntime();
    },
    async restart() {
      await settled();
      replaceRuntime();
    },
    async forgetApprovals() {
      await mongo.PermissionRequestModel.updateMany({ status: "approved" }, { $set: { status: "cancelled" } });
    },
    async approve(type, requesterId, scope) {
      const requestId = randomBytes(12).toString("hex");
      const at = dateNow();
      await requests.create({ requestId, guildId: SIMULATED_IDS.guild, type, requesterId, reason: "proba", ...scope }, at);
      const approved = await requests.resolve(SIMULATED_IDS.guild, requestId, "approved", SIMULATED_IDS.owner, {}, at);
      if (!approved) throw new Error(`Cererea ${type} nu a putut fi aprobata.`);
    }
  };
}
