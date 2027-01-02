import type { LoggerFunction } from "../../shared/logging.js";

import { createClient } from "redis";
import { errorMessage } from "../../shared/errors.js";
import redisMetrics from "./redisMetrics.js";

interface RedisClientLike {
  on: (event: "error", listener: (err: unknown) => void) => void;
  connect: () => Promise<unknown>;
  quit: () => Promise<unknown>;
  ping: () => Promise<unknown>;
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string, options?: { EX?: number }) => Promise<unknown>;
  del: (key: string) => Promise<unknown>;
  publish?: (channel: string, message: string) => Promise<unknown>;
  duplicate?: () => RedisSubscriberLike;
  destroy: () => void;
  readonly isOpen: boolean;
  readonly isReady: boolean;
}

interface RedisSubscriberLike {
  on: (event: "error", listener: (err: unknown) => void) => void;
  connect: () => Promise<unknown>;
  quit: () => Promise<unknown>;
  subscribe: (channel: string, listener: (message: string) => void) => Promise<unknown>;
  destroy: () => void;
  readonly isOpen: boolean;
  readonly isReady: boolean;
}

interface RedisClientOptions {
  url: string;
  disableOfflineQueue: boolean;
  commandOptions: { timeout: number; rejectInFlight: boolean };
  socket: { reconnectStrategy: (retries: number, cause: Error) => number | Error };
}

type RedisClientFactory = (options: RedisClientOptions) => RedisClientLike;

type RedisStatus = "disabled" | "connected" | "disconnected";

interface RedisRuntimeEnv {
  REDIS_URL?: string | undefined;
}

interface RedisRuntime {
  readonly enabled: boolean;
  getClient: () => RedisClientLike | null;
  status: () => RedisStatus;
  connect: () => Promise<void>;
  close: () => Promise<void>;
}

const COMMAND_TIMEOUT_MS = 2000;
const FIRST_CONNECT_MAX_RETRIES = 5;
const RECONNECT_BASE_DELAY_MS = 50;
const RECONNECT_MAX_DELAY_MS = 2000;
const RECONNECT_JITTER_MS = 200;

function reconnectDelayMs(retries: number): number {
  return Math.min(2 ** retries * RECONNECT_BASE_DELAY_MS, RECONNECT_MAX_DELAY_MS) + Math.floor(Math.random() * RECONNECT_JITTER_MS);
}

async function closeRedisConnection(connection: Pick<RedisSubscriberLike, "quit" | "destroy" | "isOpen" | "isReady">): Promise<void> {
  if (!connection.isOpen) return;
  if (connection.isReady) await connection.quit();
  else connection.destroy();
}

const defaultCreateClient: RedisClientFactory = options => createClient(options);

function createRedisRuntime(
  env: RedisRuntimeEnv,
  logger: LoggerFunction,
  createClientImpl: RedisClientFactory = defaultCreateClient
): RedisRuntime {
  const url = env.REDIS_URL;
  if (!url) {
    return {
      enabled: false,
      getClient: () => null,
      status: () => "disabled",
      connect: async () => {
        logger("INFO", "REDIS", "REDIS_URL nu e setat — Redis dezactivat, botul continua fara cache extern.");
      },
      close: async () => undefined
    };
  }

  let hasConnected = false;
  const client = createClientImpl({
    url,
    disableOfflineQueue: true,
    commandOptions: { timeout: COMMAND_TIMEOUT_MS, rejectInFlight: true },
    socket: {
      reconnectStrategy: (retries, cause) => !hasConnected && retries >= FIRST_CONNECT_MAX_RETRIES ? cause : reconnectDelayMs(retries)
    }
  });
  client.on("error", err => {
    redisMetrics.recordRedisError();
    logger("ERROR", "REDIS", "Eroare client Redis", errorMessage(err));
  });

  return {
    enabled: true,
    getClient: () => client,
    status: () => (client.isReady ? "connected" : "disconnected"),
    connect: async () => {
      try {
        await client.connect();
      } catch (err) {
        redisMetrics.recordRedisConnectFailure();
        throw err;
      }
      hasConnected = true;
      redisMetrics.recordRedisConnectSuccess();
      logger("INFO", "REDIS", "Redis conectat");
    },
    close: () => closeRedisConnection(client)
  };
}

export { createRedisRuntime, closeRedisConnection };
export type { RedisRuntime, RedisStatus, RedisClientLike, RedisSubscriberLike, RedisClientFactory, RedisClientOptions };
