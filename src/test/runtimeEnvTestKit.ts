import { z } from "zod";
import { createEnv } from "../shared/env.js";
import type { RuntimeEnv } from "../config/runtimeEnvTypes.js";
import type { BootValidatedEnv } from "../app/appRuntimeContracts.js";
import { numberFrom } from "../shared/plainValues.js";

const REQUIRED_ENV: Readonly<Record<string, string>> = {
  MONGO_URI: "mongodb://localhost/test",
  DISCORD_TOKEN: "test-token",
  DISCORD_CLIENT_ID: "test-client"
};

function parseEnvNumber(name: string, defaultValue: number): number {
  const raw = numberFrom(process.env[name]);
  return Number.isFinite(raw) ? raw : defaultValue;
}

export function testRuntimeEnv(overrides: Partial<RuntimeEnv> = {}): RuntimeEnv {
  const saved = new Map(Object.keys(REQUIRED_ENV).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(REQUIRED_ENV)) process.env[key] = value;
  try {
    return { ...createEnv({ z, logger: () => undefined, parseEnvNumber, RAW_LOG_LEVEL: "INFO" }).env, ...overrides };
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

export function testBootEnv(overrides: Partial<RuntimeEnv> = {}): BootValidatedEnv {
  const env = testRuntimeEnv(overrides);
  return { ...env, MONGO_URI: env.MONGO_URI ?? "mongodb://localhost/test", DISCORD_TOKEN: env.DISCORD_TOKEN ?? "test-token" };
}
