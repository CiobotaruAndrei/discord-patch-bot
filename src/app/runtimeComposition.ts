import mongoContext from "../infra/mongo/mongoContext.js";
import { composeMongoContextBundles } from "../infra/mongo/mongoContextBundles.js";
import { createMongoPorts } from "../infra/mongo/mongoPortAdapters.js";
import { createSourcePorts } from "../sources/sourcePortAdapters.js";
import axios from "axios";
import { createAdminAlerts } from "../features/admin-alerts/adminAlerts.js";
import { createOperatorWebhook } from "../infra/http/operatorWebhook.js";
import { createRedisRuntime } from "../infra/redis/redisClient.js";
import { createRedisCache } from "../infra/redis/redisCache.js";
import { createSourceRegistry } from "../sources/sourceRegistryFactory.js";
import { createCircuitBreakerStore } from "../sources/updates/circuitBreakerStore.js";
import type { SourceRuntimeDeps } from "../sources/runtime.js";
import type { CommandRuntimeInput } from "../features/command-runtime/commandRuntimeDependencies.js";

const redisRuntime = createRedisRuntime(mongoContext.env, mongoContext.logger);
const redisCache = createRedisCache({ runtime: redisRuntime, logger: mongoContext.logger });
const adminAlerts = createAdminAlerts({
  cooldowns: mongoContext.adminAlertCooldowns,
  webhook: createOperatorWebhook({ url: mongoContext.env.ADMIN_WEBHOOK_URL, http: axios }),
  GuildModel: mongoContext.collections.GuildModel,
  operatorActivity: mongoContext.operatorActivity,
  logger: mongoContext.logger
});
const sourceRuntimeDeps: SourceRuntimeDeps = {
  env: mongoContext.env,
  logger: mongoContext.logger,
  getAbortSignal: mongoContext.getAbortSignal,
  getCurrencyConfig: mongoContext.getCurrencyConfig,
  formatPrice: mongoContext.formatPrice,
  runConcurrent: mongoContext.runConcurrent,
  adminAlert: adminAlerts.adminAlert,
  SchemaDriftError: mongoContext.SchemaDriftError,
  circuitBreakerStore: createCircuitBreakerStore(mongoContext.CircuitBreakerModel),
  saveSourceAnswer: mongoContext.saveSourceAnswer
};
const sourceRegistry = createSourceRegistry(sourceRuntimeDeps);

const commandRuntimeInput: CommandRuntimeInput = {
  mongo: mongoContext,
  sources: sourceRegistry,
  redis: redisRuntime,
  redisCache,
  adminAlert: adminAlerts.adminAlert
};

const mongoContextBundles = composeMongoContextBundles(mongoContext);
const mongoPorts = createMongoPorts(mongoContext);
const sourcePorts = createSourcePorts(sourceRegistry);

export { adminAlerts, redisRuntime, sourceRuntimeDeps, sourceRegistry, commandRuntimeInput, mongoContextBundles, mongoPorts, sourcePorts };
