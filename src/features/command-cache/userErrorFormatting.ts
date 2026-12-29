import type { LoggerFunction } from "../../shared/logging.js";
import { UserFacingError } from "../../shared/errors.js";
import { failureText } from "../command-routing/commandFailure.js";
import { tr } from "../../shared/language/botLanguage.js";

interface UserErrorFormattingDeps {
  logger: LoggerFunction;
}

export function createUserErrorFormatting({ logger }: UserErrorFormattingDeps) {
  function formatUserError(err: unknown, defaultMsg = tr`A aparut o eroare interna.`, errorCode: string | null = null): string {
    if (err instanceof UserFacingError) return failureText(err.message);
    const detail = err && typeof err === "object"
      ? ((err as { stack?: unknown; message?: unknown }).stack || (err as { message?: unknown }).message || err)
      : err;
    if (err) logger("WARN", "USER_COMMAND", `${defaultMsg}${errorCode ? ` [${errorCode}]` : ""}`, detail);
    const suffix = errorCode ? ` \`[${errorCode}]\`` : "";
    return failureText(`${defaultMsg}${suffix}`);
  }

  return { formatUserError };
}
