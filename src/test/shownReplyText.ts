import { failureText, type CommandReply } from "../shared/commandReply.js";
import { UserFacingError } from "../shared/errors.js";

export function shownReplyText(reply: CommandReply | null): string {
  if (reply === null) return "";
  return typeof reply === "string" ? reply : failureText(reply.message);
}

export async function showingRefusal(command: unknown, show: (text: string) => unknown): Promise<unknown> {
  try {
    return await command;
  } catch (error: unknown) {
    if (!(error instanceof UserFacingError)) throw error;
    await show(failureText(error.message));
    return undefined;
  }
}
