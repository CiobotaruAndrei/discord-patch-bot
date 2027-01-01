import { recordOf } from "./unknownValues.js";
import { describeValue, numberFrom } from "./plainValues.js";

const MONGO_DUPLICATE_KEY = 11000;

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || [err.name, recordOf(err).status].filter(Boolean).join(" ");
  const fields = recordOf(err);
  return "message" in fields ? describeValue(fields.message) : describeValue(err);
}

function errorDetail(err: unknown): string {
  if (err instanceof Error) return err.stack || err.message;
  const { stack } = recordOf(err);
  return typeof stack === "string" ? stack : errorMessage(err);
}

function errorCode(err: unknown): unknown {
  return recordOf(err).code;
}

function isDuplicateKeyError(err: unknown): boolean {
  return numberFrom(errorCode(err)) === MONGO_DUPLICATE_KEY;
}

const UNKNOWN_CHANNEL = 10003;
const MISSING_ACCESS = 50001;
const UNKNOWN_MEMBER = 10007;
const UNKNOWN_USER = 10013;
const UNKNOWN_BAN = 10026;

function isMemberMissingError(err: unknown): boolean {
  const code = numberFrom(errorCode(err));
  return code === UNKNOWN_MEMBER || code === UNKNOWN_USER;
}

function isChannelUnreachableError(err: unknown): boolean {
  const code = numberFrom(errorCode(err));
  return code === UNKNOWN_CHANNEL || code === MISSING_ACCESS;
}

function isBanMissingError(err: unknown): boolean {
  return numberFrom(errorCode(err)) === UNKNOWN_BAN;
}

const TOO_MANY_REQUESTS = 429;
const NETWORK_ERROR_NAMES: ReadonlySet<unknown> = new Set(["AbortError", "TimeoutError", "RateLimitError"]);

function isTemporaryDiscordError(err: unknown): boolean {
  const { status, name, code, cause } = recordOf(err);
  if (typeof status === "number") return status >= 500 || status === TOO_MANY_REQUESTS;
  if (NETWORK_ERROR_NAMES.has(name)) return true;
  if (typeof code === "string" && /^(E[A-Z]+|UND_ERR_[A-Z_]+)$/.test(code)) return true;
  return cause !== undefined && cause !== err && isTemporaryDiscordError(cause);
}

function unlessTemporary<Fallback>(fallback: Fallback): (err: unknown) => Fallback {
  return err => {
    if (isTemporaryDiscordError(err)) throw err;
    return fallback;
  };
}

export class UserFacingError extends Error {}

export { isTemporaryDiscordError, unlessTemporary };
export { isMemberMissingError, isChannelUnreachableError, isBanMissingError };
export { errorMessage, errorDetail, errorCode, isDuplicateKeyError };
