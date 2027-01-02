import { errorCode, errorMessage } from "./errors.js";
import type { LoggerFunction } from "./logging.js";
import { numberFrom } from "./plainValues.js";

export interface FailureLog {
  note: (operation: string, error: unknown, guildId?: string | null) => void;
  instead: <Fallback>(operation: string, fallback: Fallback, guildId?: string | null) => (error: unknown) => Fallback;
}

const UNKNOWN_MESSAGE = 10008;
const UNKNOWN_MEMBER = 10007;
const UNKNOWN_USER = 10013;
const UNKNOWN_INTERACTION = 10062;
const DIRECT_MESSAGES_CLOSED = 50007;
const EVERYDAY_DISCORD_ANSWERS: ReadonlySet<number> = new Set([
  UNKNOWN_MESSAGE, UNKNOWN_MEMBER, UNKNOWN_USER, UNKNOWN_INTERACTION, DIRECT_MESSAGES_CLOSED
]);

export function createFailureLog(logger: LoggerFunction, scope: string): FailureLog {
  function note(operation: string, error: unknown, guildId?: string | null): void {
    logger(
      EVERYDAY_DISCORD_ANSWERS.has(numberFrom(errorCode(error))) ? "DEBUG" : "WARN",
      scope,
      "O operatie a esuat; se continua fara rezultatul ei",
      { operation, ...guildId ? { guildId } : {}, error: errorMessage(error) }
    );
  }

  return {
    note,
    instead: (operation, fallback, guildId) => error => {
      note(operation, error, guildId);
      return fallback;
    }
  };
}
