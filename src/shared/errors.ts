import { recordOf } from "./unknownValues.js";

const MONGO_DUPLICATE_KEY = 11000;

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  const fields = recordOf(err);
  return "message" in fields ? String(fields.message) : String(err);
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
  return Number(errorCode(err)) === MONGO_DUPLICATE_KEY;
}

const UNKNOWN_CHANNEL = 10003;
const MISSING_ACCESS = 50001;
const UNKNOWN_MEMBER = 10007;
const UNKNOWN_USER = 10013;
const UNKNOWN_BAN = 10026;

function isMemberMissingError(err: unknown): boolean {
  const code = Number(errorCode(err));
  return code === UNKNOWN_MEMBER || code === UNKNOWN_USER;
}

function isChannelUnreachableError(err: unknown): boolean {
  const code = Number(errorCode(err));
  return code === UNKNOWN_CHANNEL || code === MISSING_ACCESS;
}

function isBanMissingError(err: unknown): boolean {
  return Number(errorCode(err)) === UNKNOWN_BAN;
}

export class UserFacingError extends Error {}

export { isMemberMissingError, isChannelUnreachableError, isBanMissingError };
export { errorMessage, errorDetail, errorCode, isDuplicateKeyError };
