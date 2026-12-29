import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import { errorMessage } from "../../shared/errors.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { waitFor } from "../../shared/wait.js";

interface MongoRetryOptions {
  retries?: number;
  label?: string;
}

interface MongoConnectionState {
  readyState: number;
  once(event: "connected" | "error", listener: () => void): unknown;
  off(event: "connected" | "error", listener: () => void): unknown;
}

interface MongoRetryContext {
  mongoose: { connection: MongoConnectionState };
  logger: LoggerFunction;
  env: Pick<RuntimeEnv, "MONGO_RETRY_ATTEMPTS">;
}

interface MongoErrorLike {
  name?: string;
  code?: unknown;
  errorLabels?: unknown;
  message?: unknown;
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

const TRANSIENT_MONGO_ERRORS: ReadonlySet<string> = new Set(["MongoNetworkError", "MongoNetworkTimeoutError", "MongoPoolClearedError"]);
const TRANSIENT_MONGO_LABELS: ReadonlySet<unknown> = new Set(["TransientTransactionError", "RetryableWriteError"]);

function isTransientMongoError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const mongoErr = err as MongoErrorLike;
  if (typeof mongoErr.name === "string" && TRANSIENT_MONGO_ERRORS.has(mongoErr.name)) return true;
  if (typeof mongoErr.code === "number" && TRANSIENT_MONGO_CODES.has(mongoErr.code)) return true;
  if (Array.isArray(mongoErr.errorLabels) && mongoErr.errorLabels.some(label => TRANSIENT_MONGO_LABELS.has(label))) return true;
  return false;
}

export function createMongoRetry({ mongoose, logger, env }: MongoRetryContext) {
  async function waitForMongoReady(timeoutMs = 10000): Promise<boolean> {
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

  async function withMongoRetry<T>(
    fn: () => Promise<T>,
    { retries = env.MONGO_RETRY_ATTEMPTS, label = "mongo-op" }: MongoRetryOptions = {}
  ): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i <= retries; i++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        if (!isTransientMongoError(err) || i === retries) throw err;
        const waitMs = Math.round(100 * (2 ** i) * (0.5 + Math.random()));
        logger(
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

  return { waitForMongoReady, withMongoRetry };
}
