import type { SharedRuntimeDeps, RuntimeServices } from "../appRuntimeContracts.js";
import { createMetricRecorders } from "../health/metricRecorders.js";
import { createSlowOperationLog } from "../../shared/slowOperationLog.js";
import { createCommandActivityRecorder } from "../../features/operator-report/commandActivityRecorder.js";
import { intentNamesForRole } from "../../shared/botRole.js";
import { deliverEventsInGuildLanguage } from "./guildLanguageEvents.js";
import { createIngressActivityTracker } from "../lifecycle/ingressActivityTracker.js";

import ________infra_redis_redisMetrics from "../../infra/redis/redisMetrics.js";
const { attachRedisMetrics } = ________infra_redis_redisMetrics;

import { createIsolatedInspectionFromEnvironment } from "../../features/threat-inspection/isolatedInspection.js";
import { createUntrustedContentInspection } from "../../features/threat-inspection/untrustedContentInspection.js";

function createRuntimeServices(deps: SharedRuntimeDeps, role: SharedRuntimeDeps["mongo"]["env"]["BOT_ROLE"] = deps.mongo.env.BOT_ROLE): RuntimeServices {
  const { Client, GatewayIntentBits, Partials, loadConfig, createMetrics, createRateLimiter, scrapers, mongo } = deps;
  const { env, setAdminAlertDiscordClient, logger } = mongo;
  const { config, games } = loadConfig(env.CONFIG_PATH);
  const metrics = createMetrics();
  scrapers.attachMetrics(metrics);
  attachRedisMetrics(metrics);
  mongo.guildSettingsBus.attachMetrics(metrics);
  const client = new Client({ intents: intentNamesForRole(role).map(name => GatewayIntentBits[name]), partials: [Partials.Message], allowedMentions: { parse: [] } });
  deliverEventsInGuildLanguage(client, mongo.guildLanguages);
  setAdminAlertDiscordClient(client);
  const lifecycle = { isShuttingDown: false };
  const ingress = createIngressActivityTracker();
  const inMemory = createMetricRecorders(metrics, createSlowOperationLog({ logger }));
  const recorders = { ...inMemory, command: createCommandActivityRecorder(inMemory.command, mongo.operatorActivity, logger) };
  const isolated = createIsolatedInspectionFromEnvironment({ env, metrics: recorders.inspector, logger });
  logger("INFO", "NATIVE-INSPECTOR", isolated.reason);
  const contentInspection = createUntrustedContentInspection({ isolated, coverageGaps: recorders.coverageGaps });
  const rateLimiter = createRateLimiter(env, recorders.httpServer);
  return { client, metrics, recorders, contentInspection, lifecycle, ingress, rateLimiter, config, games };
}

export { createRuntimeServices };

