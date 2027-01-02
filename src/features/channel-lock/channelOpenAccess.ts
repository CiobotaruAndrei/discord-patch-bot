import { fieldAt, identifier } from "../../shared/discordGuildReading.js";
import { callMethod, recordsInCollection } from "../../shared/objectMethods.js";
import type { RoleWritingAccess } from "../anti-raid/antiRaidIncidentTypes.js";

type WritingFlag = "SendMessages" | "SendMessagesInThreads";

const ROLE_OVERWRITE = 0;

function overwriteAllows(overwrite: unknown, flag: WritingFlag): boolean {
  return callMethod(fieldAt(overwrite, "allow"), "has", flag) === true;
}

export function overwriteDenies(overwrite: unknown, flag: WritingFlag): boolean {
  return callMethod(fieldAt(overwrite, "deny"), "has", flag) === true;
}

export function overwriteState(overwrite: unknown, flag: WritingFlag): boolean | null {
  if (overwriteAllows(overwrite, flag)) return true;
  return overwriteDenies(overwrite, flag) ? false : null;
}

export function rolesWithExplicitWriting(channel: unknown, everyoneId: string | undefined): RoleWritingAccess[] {
  return recordsInCollection(fieldAt(channel, "permissionOverwrites", "cache")).flatMap(overwrite => {
    const roleId = identifier(overwrite.id);
    if (!roleId || roleId === everyoneId || overwrite.type !== ROLE_OVERWRITE) return [];
    const sendMessages = overwriteAllows(overwrite, "SendMessages");
    const threadMessages = overwriteAllows(overwrite, "SendMessagesInThreads");
    return sendMessages || threadMessages ? [{ roleId, sendMessages, threadMessages }] : [];
  });
}

export function hasActiveThreads(channel: unknown): boolean {
  return recordsInCollection(fieldAt(channel, "threads", "cache"))
    .some(thread => thread.archived !== true && thread.locked !== true);
}
