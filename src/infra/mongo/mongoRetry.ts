import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import { errorMessage, isDuplicateKeyError } from "../../shared/errors.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { fieldOf } from "../../shared/unknownValues.js";
import { waitFor } from "../../shared/wait.js";

interface MongoRetryOptions {
  retries?: number;
  label?: string;
}

interface MongoConnectionState {
  readyState: number;
  once: (event: "connected" | "error", listener: () => void) => void;
  off: (event: "connected" | "error", listener: () => void) => void;
}

interface MongoRetryContext {
  mongoose: { connection: MongoConnectionState };
  logger: LoggerFunction;
  env: Pick<RuntimeEnv, "MONGO_RETRY_ATTEMPTS">;
}

interface OperationPolicy<T> {
  label: string;
  repeatable: boolean;
  confirm?: (result: T) => T | undefined;
  findApplied?: () => Promise<T | undefined>;
}

export type RepeatOperation = <T>(attempt: () => Promise<T>, policy: OperationPolicy<T>) => Promise<T>;

const PROOF_PAUSES_MS: readonly number[] = [1_000, 2_000, 4_000];

type FailureOutcome = "final" | "notApplied" | "unknown";

const NOT_APPLIED_CODES: ReadonlySet<unknown> = new Set([112, 10107, 13435, 13436]);
const UNKNOWN_OUTCOME_CODES: ReadonlySet<unknown> = new Set([189, 11600, 11602]);
const UNKNOWN_OUTCOME_ERRORS: ReadonlySet<unknown> = new Set(["MongoNetworkError", "MongoNetworkTimeoutError", "MongoPoolClearedOnNetworkError"]);
const TRANSIENT_MONGO_LABELS: readonly unknown[] = ["TransientTransactionError", "RetryableWriteError"];

function failureOutcome(err: unknown): FailureOutcome {
  const name = fieldOf(err, "name");
  const code = fieldOf(err, "code");
  const labels = fieldOf(err, "errorLabels");
  const labelled = (label: unknown): boolean => Array.isArray(labels) && labels.includes(label);
  if (labelled("NoWritesPerformed") || name === "MongoPoolClearedError") return "notApplied";
  if (NOT_APPLIED_CODES.has(code)) return name === "MongoWriteConcernError" ? "unknown" : "notApplied";
  if (UNKNOWN_OUTCOME_ERRORS.has(name) || UNKNOWN_OUTCOME_CODES.has(code) || TRANSIENT_MONGO_LABELS.some(labelled)) return "unknown";
  return "final";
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

  const exhausted = new WeakSet<Error>();

  async function pauseBeforeRetry(label: string, attempt: number, retries: number, err: unknown): Promise<void> {
    const waitMs = Math.round(100 * (2 ** attempt) * (0.5 + Math.random()));
    logger("WARN", "MONGO_RETRY", `Retry ${label} (attempt ${attempt + 1}/${retries + 1}) dupa ${waitMs}ms`, errorMessage(err));
    await waitFor(waitMs);
  }

  async function proveApplied<T>(findApplied: () => Promise<T | undefined>): Promise<T | undefined> {
    for (const pauseMs of PROOF_PAUSES_MS) {
      try {
        return await findApplied();
      } catch {
        await waitFor(pauseMs);
      }
    }
    return findApplied().catch(() => undefined);
  }

  function giveUp(err: unknown): never {
    if (err instanceof Error) exhausted.add(err);
    throw err;
  }

  const repeatOperation: RepeatOperation = async (attempt, { label, repeatable, confirm, findApplied }) => {
    const retries = env.MONGO_RETRY_ATTEMPTS;
    let unanswered: { error: unknown } | null = null;
    for (let i = 0; ; i++) {
      const settled = await attempt().then(result => ({ result }), (error: unknown) => ({ error }));
      if ("result" in settled) {
        const confirmed = unanswered && confirm ? confirm(settled.result) : settled.result;
        if (unanswered && confirmed === undefined) throw unanswered.error;
        return confirmed ?? settled.result;
      }
      const { error } = settled;
      if (unanswered && isDuplicateKeyError(error)) {
        const applied = findApplied ? await proveApplied(findApplied) : undefined;
        if (applied === undefined) throw unanswered.error;
        return applied;
      }
      const outcome = failureOutcome(error);
      if (outcome === "final" || (outcome === "unknown" && !repeatable)) throw error;
      if (outcome === "unknown") unanswered = { error };
      if (i >= retries) return (unanswered && findApplied ? await proveApplied(findApplied) : undefined) ?? giveUp(error);
      await pauseBeforeRetry(label, i, retries, error);
    }
  };

  async function withMongoRetry<T>(
    fn: () => Promise<T>,
    { retries = env.MONGO_RETRY_ATTEMPTS, label = "mongo-op" }: MongoRetryOptions = {}
  ): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await fn();
      } catch (err) {
        if (failureOutcome(err) === "final" || i >= retries || (err instanceof Error && exhausted.has(err))) throw err;
        await pauseBeforeRetry(label, i, retries, err);
      }
    }
  }

  return { waitForMongoReady, withMongoRetry, repeatOperation };
}
