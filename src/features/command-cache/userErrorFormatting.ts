import { tr } from "../../shared/language/botLanguage.js";

type Logger = (level: string, context: string, message: string, meta?: unknown) => void;

interface UserErrorFormattingDeps {
  logger: Logger;
}

export function createUserErrorFormatting({ logger }: UserErrorFormattingDeps) {
  function formatUserError(err: unknown, defaultMsg = tr`A aparut o eroare interna.`, errorCode: string | null = null): string {
    const detail = err && typeof err === "object"
      ? ((err as { stack?: unknown; message?: unknown }).stack || (err as { message?: unknown }).message || err)
      : err;
    if (err) logger("WARN", "USER_COMMAND", `${defaultMsg}${errorCode ? ` [${errorCode}]` : ""}`, detail);
    const suffix = errorCode ? ` \`[${errorCode}]\`` : "";
    return tr`Eroare: ${defaultMsg}${suffix}`;
  }

  return { formatUserError };
}
