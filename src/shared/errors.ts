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

export { errorMessage, errorDetail, errorCode, isDuplicateKeyError };
