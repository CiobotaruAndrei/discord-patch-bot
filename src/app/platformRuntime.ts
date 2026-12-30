import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";

import type { RuntimeEnv } from "../config/runtimeEnvTypes.js";
import { createEnv } from "../shared/env.js";
import { createLogging } from "../shared/logging.js";
import type { BootValidatedEnv } from "./appRuntimeContracts.js";

function requireBootEnv(env: RuntimeEnv): BootValidatedEnv {
  if (!env.MONGO_URI || !env.DISCORD_TOKEN) {
    throw new Error("MONGO_URI si DISCORD_TOKEN trebuie validate inainte de compunerea runtime-ului");
  }
  return { ...env, MONGO_URI: env.MONGO_URI, DISCORD_TOKEN: env.DISCORD_TOKEN };
}

export function createPlatformRuntime() {
  const { logger, requestContext, getAbortSignal, parseEnvNumber, RAW_LOG_LEVEL } = createLogging({ AsyncLocalStorage });
  const { env } = createEnv({ z, logger, parseEnvNumber, RAW_LOG_LEVEL });
  return { logger, requestContext, getAbortSignal, env: requireBootEnv(env) };
}
