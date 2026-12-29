import { waitFor } from "./wait.js";
import type { Mongoose } from "mongoose";
import type { ConcurrentRunOptions, ConcurrentRunResult } from "./concurrencyPort.js";
import type { LoggerFunction } from "./logging.js";
import type { RuntimeEnv } from "../config/runtimeEnvTypes.js";
import { errorMessage } from "./errors.js";

export type MaybePromise<T> = T | Promise<T>;

interface MongoRetryOptions {
  retries?: number;
  label?: string;
}

interface UtilitiesContext {
  mongoose: Mongoose;
  logger: LoggerFunction;
  env: RuntimeEnv;
  runConcurrent?: typeof runConcurrent;
  waitForMongoReady?: typeof waitForMongoReady;
  isTransientMongoError?: typeof isTransientMongoError;
  withMongoRetry?: typeof withMongoRetry;
}

interface MongoErrorLike {
  name?: string;
  code?: unknown;
  errorLabels?: unknown;
  message?: unknown;
}

async function runConcurrent<T>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => MaybePromise<unknown>,
  { shouldAbort = null, errorLogger = null }: ConcurrentRunOptions<T> = {}
): Promise<ConcurrentRunResult<T>> {
  if (!Array.isArray(items) || items.length === 0) return { processed: 0, errors: [] };
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  let nextIndex = 0;
  let processed = 0;
  const errors: ConcurrentRunResult<T>["errors"] = [];

  async function worker(): Promise<void> {
    while (true) {
      if (shouldAbort && shouldAbort()) return;
      const myIndex = nextIndex++;
      if (myIndex >= items.length) return;
      try {
        await fn(items[myIndex], myIndex);
        processed++;
      } catch (err) {
        errors.push({ index: myIndex, item: items[myIndex], error: err });
        if (errorLogger) {
          try { errorLogger(items[myIndex], err); } catch {  }
        }
      }
    }
  }

  const workers = Array.from({ length: workerCount }, () => worker());
  await Promise.all(workers);
  return { processed, errors };
}

async function mapWithConcurrency<T, R>(items: readonly T[], concurrency: number, mapper: (item: T, index: number) => MaybePromise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  if (items.length === 0) return results;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  let nextIndex = 0;
  async function worker(): Promise<void> {
    while (true) {
      const myIndex = nextIndex++;
      if (myIndex >= items.length) return;
      results[myIndex] = await mapper(items[myIndex], myIndex);
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

async function waitForMongoReady(timeoutMs = 10000): Promise<boolean> {
  const { mongoose } = runtimeContext;
  if (mongoose.connection.readyState === 1) return true;
  return new Promise<boolean>((resolve) => {
    let resolved = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      mongoose.connection.off("connected", onConnected);
      mongoose.connection.off("error", onError);
      if (timeoutId) clearTimeout(timeoutId);
    };
    const onConnected = () => {
      if (resolved) return;
      resolved = true; cleanup(); resolve(true);
    };
    const onError = () => {
      if (resolved) return;
      resolved = true; cleanup(); resolve(false);
    };
    timeoutId = setTimeout(() => {
      if (resolved) return;
      resolved = true; cleanup(); resolve(mongoose.connection.readyState === 1);
    }, timeoutMs);
    mongoose.connection.once("connected", onConnected);
    mongoose.connection.once("error", onError);
    if (mongoose.connection.readyState === 1 && !resolved) {
      resolved = true; cleanup(); resolve(true);
    }
  });
}

const TRANSIENT_MONGO_CODES = new Set([
  112,
  189,
  11600,
  11602,
  10107,
  13435,
  13436
]);

function isTransientMongoError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const mongoErr = err as MongoErrorLike;
  if (mongoErr.name === "MongoNetworkError") return true;
  if (mongoErr.name === "MongoNetworkTimeoutError") return true;
  if (typeof mongoErr.code === "number" && TRANSIENT_MONGO_CODES.has(mongoErr.code)) return true;
  if (Array.isArray(mongoErr.errorLabels) && mongoErr.errorLabels.includes("TransientTransactionError")) return true;
  return false;
}

async function withMongoRetry<T>(
  fn: () => Promise<T>,
  { retries = runtimeContext.env.MONGO_RETRY_ATTEMPTS, label = "mongo-op" }: MongoRetryOptions = {}
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransientMongoError(err) || i === retries) throw err;
      const waitMs = Math.round(100 * (2 ** i) * (0.5 + Math.random()));
      runtimeContext.logger(
        "WARN",
        "MONGO_RETRY",
        `Retry ${label} (attempt ${i + 1}/${retries + 1}) dupa ${waitMs}ms`,
        errorMessage(err)
      );
      await waitFor(waitMs);
    }
  }
  throw lastErr;
}

let runtimeContext: Pick<UtilitiesContext, "mongoose" | "logger" | "env">;

function buildUtilitiesFrom(context: UtilitiesContext) {
  runtimeContext = {
    mongoose: context.mongoose,
    logger: context.logger,
    env: context.env
  };

  return {
    runConcurrent,
    waitForMongoReady,
    isTransientMongoError,
    withMongoRetry
  };
}

function attachUtilities(target: UtilitiesContext): void {
  Object.assign(target, buildUtilitiesFrom(target));
}

attachUtilities.buildFrom = buildUtilitiesFrom;

Object.assign(attachUtilities, {
  isTransientMongoError
});

attachUtilities.runConcurrent = runConcurrent;
attachUtilities.mapWithConcurrency = mapWithConcurrency;

export default attachUtilities;
