import axios from "axios";
import { createAdminAlerts } from "../features/admin-alerts/adminAlerts.js";
import { createRaidInterventionSeam } from "../features/anti-raid/antiRaidInterventionSeam.js";
import type { CommandRuntimeInput } from "../features/command-runtime/commandRuntimeDependencies.js";
import { createOperatorWebhook } from "../infra/http/operatorWebhook.js";
import { createMongoContext } from "../infra/mongo/mongoContext.js";
import { createMongoPorts } from "../infra/mongo/mongoPortAdapters.js";
import { createRedisCache } from "../infra/redis/redisCache.js";
import { createRedisRuntime } from "../infra/redis/redisClient.js";
import { runConcurrent } from "../shared/concurrentWork.js";
import { SchemaDriftError, formatPrice, getCurrencyConfig } from "../shared/domain.js";
import { createFailureLog } from "../shared/failureLog.js";
import type { SourceRuntimeDeps } from "../sources/runtime.js";
import { createSourcePorts } from "../sources/sourcePortAdapters.js";
import { createSourceRegistry } from "../sources/sourceRegistryFactory.js";
import { createCircuitBreakerStore } from "../sources/updates/circuitBreakerStore.js";
import { createPlatformRuntime } from "./platformRuntime.js";

const platform = createPlatformRuntime();
const { logger, env, getAbortSignal } = platform;
const mongoContext = createMongoContext({ logger, env });
const redisRuntime = createRedisRuntime(env, logger);
const redisCache = createRedisCache({ runtime: redisRuntime, logger });
const adminAlerts = createAdminAlerts({
  cooldowns: mongoContext.alerts.adminAlertCooldowns,
  webhook: createOperatorWebhook({ url: env.ADMIN_WEBHOOK_URL, http: axios }),
  GuildModel: mongoContext.collections.GuildModel,
  operatorActivity: mongoContext.stores.operatorActivity,
  logger
});
const { adminAlert } = adminAlerts;
const raidIntervention = createRaidInterventionSeam(createFailureLog(logger, "ANTI_RAID"));
const sourceRuntimeDeps: SourceRuntimeDeps = {
  env,
  logger,
  getAbortSignal,
  getCurrencyConfig,
  formatPrice,
  runConcurrent,
  adminAlert,
  SchemaDriftError,
  circuitBreakerStore: createCircuitBreakerStore(mongoContext.sources.CircuitBreakerModel),
  saveSourceAnswer: mongoContext.systemState.saveSourceAnswer
};
const sourceRegistry = createSourceRegistry(sourceRuntimeDeps);

const commandRuntimeInput: CommandRuntimeInput = {
  logger,
  env,
  mongo: mongoContext,
  sources: sourceRegistry,
  redis: redisRuntime,
  redisCache,
  adminAlert,
  raidIntervention
};

const runtimeMongo = {
  ...platform,
  ...mongoContext.connection,
  ...mongoContext.collections,
  ...mongoContext.stores,
  ...mongoContext.locks,
  ...mongoContext.migrations,
  ...mongoContext.systemState,
  ...mongoContext.guildCache,
  ...mongoContext.snapshots,
  ...mongoContext.sources,
  ...adminAlerts
};
const mongoPorts = createMongoPorts(mongoContext.guildCache);
const sourcePorts = createSourcePorts(sourceRegistry);

export { adminAlerts, redisRuntime, sourceRuntimeDeps, sourceRegistry, commandRuntimeInput, mongoContext, runtimeMongo, raidIntervention, mongoPorts, sourcePorts };
