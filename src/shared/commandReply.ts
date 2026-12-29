import { UserFacingError } from "./errors.js";
import { tr } from "./language/botLanguage.js";

export type CommandReply = string | UserFacingError;

const ALREADY_NAMES_ERROR = /^(?:eroare|error|database error)\b/i;

export function success(text: string): string {
  return tr`OK: ${text}`;
}

export function notice(text: string): string {
  return tr`Info: ${text}`;
}

export function warning(text: string): string {
  return tr`Atentie: ${text}`;
}

export function failureText(message: string): string {
  return ALREADY_NAMES_ERROR.test(message) ? message : tr`Eroare: ${message}`;
}

export function refusal(message: string): UserFacingError {
  return new UserFacingError(message);
}

export function isRefusal(error: unknown): boolean {
  return error instanceof UserFacingError && error.cause === undefined;
}

export function acceptedReply(reply: CommandReply): string {
  if (reply instanceof UserFacingError) throw reply;
  return reply;
}
