import { tr } from "../../shared/language/botLanguage.js";
import { everyoneRoleId, fieldAt } from "../../shared/discordGuildReading.js";
import { asyncMethodOf, callMethod } from "../../shared/objectMethods.js";
import { errorMessage } from "../../shared/errors.js";
import { recordOf } from "../../shared/unknownValues.js";
import {
  overwriteDenies,
  overwriteState,
  rolesWithExplicitWriting
} from "../../features/command-security/guards/channelOpenAccess.js";
import { ELEVATED_PERMISSION_FLAGS } from "../../features/command-security/permissions-and-delegation/elevatedPermissions.js";
import type { ChannelLockResult } from "../../features/command-security/anti-raid/antiRaidIntervention.js";
import type { RoleWritingAccess, LockedChannelAccess } from "../../features/command-security/anti-raid/antiRaidIncidentTypes.js";

type Report = (message: string, detail: Record<string, unknown>) => void;
type OverwriteEdit = (...args: readonly unknown[]) => Promise<unknown>;

const lockReason = () => ({ reason: tr`Anti-raid: lockdown` });
const unlockReason = () => ({ reason: tr`Anti-raid: ridicarea lockdown-ului` });
const NOT_LOCKED: ChannelLockResult = { locked: false, previousSendMessages: null };

function isThread(channel: unknown): boolean {
  return callMethod(channel, "isThread") === true;
}

function guildRole(guild: unknown, roleId: string): unknown {
  return callMethod(fieldAt(guild, "roles", "cache"), "get", roleId);
}

function keepsWriting(role: unknown): boolean {
  if (fieldAt(role, "tags", "botId")) return true;
  return ELEVATED_PERMISSION_FLAGS.some(flag => callMethod(fieldAt(role, "permissions"), "has", flag) === true);
}

function overwriteOf(channel: unknown, id: string): unknown {
  return callMethod(fieldAt(channel, "permissionOverwrites", "cache"), "get", id);
}

function writingFields(access: RoleWritingAccess, value: true | null): Record<string, true | null> {
  return {
    ...(access.sendMessages ? { SendMessages: value } : {}),
    ...(access.threadMessages ? { SendMessagesInThreads: value } : {})
  };
}

async function lockThread(thread: unknown): Promise<ChannelLockResult> {
  const edit = asyncMethodOf(thread, "edit");
  if (!edit) return NOT_LOCKED;
  const alreadyLocked = fieldAt(thread, "locked") === true;
  if (!alreadyLocked) await edit({ locked: true, ...lockReason() });
  return { locked: true, previousSendMessages: alreadyLocked ? false : null };
}

async function unlockThread(thread: unknown, previousSendMessages: boolean | null): Promise<boolean> {
  if (previousSendMessages === false) return true;
  const edit = asyncMethodOf(thread, "edit");
  if (!edit) return false;
  const archived = fieldAt(thread, "archived") === true;
  await edit({ ...(archived ? { archived: false } : {}), locked: false, ...unlockReason() });
  return true;
}

async function closeRoles(guild: unknown, channel: unknown, everyoneId: string, edit: OverwriteEdit, report: Report): Promise<RoleWritingAccess[]> {
  const closed: RoleWritingAccess[] = [];
  for (const access of rolesWithExplicitWriting(channel, everyoneId)) {
    const role = guildRole(guild, access.roleId);
    if (!role || keepsWriting(role)) continue;
    try {
      await edit(access.roleId, writingFields(access, null), lockReason());
      closed.push(access);
    } catch (error) {
      report("Rolul isi pastreaza dreptul explicit de a scrie in canalul blocat", { roleId: access.roleId, error: errorMessage(error) });
    }
  }
  return closed;
}

export async function lockRaidChannel(
  guild: unknown,
  channel: unknown,
  beforeLock: (edit: OverwriteEdit) => Promise<void>,
  report: Report
): Promise<ChannelLockResult> {
  if (isThread(channel)) return lockThread(channel);
  const edit = asyncMethodOf(recordOf(channel).permissionOverwrites, "edit");
  const everyoneId = everyoneRoleId(guild);
  if (!edit || !everyoneId) return NOT_LOCKED;
  const current = overwriteOf(channel, everyoneId);
  const previousSendMessages = overwriteState(current, "SendMessages");
  const previousThreadMessages = overwriteState(current, "SendMessagesInThreads");

  await beforeLock(edit);
  const threadsClosed = await edit(everyoneId, { SendMessages: false, SendMessagesInThreads: false }, lockReason()).then(() => true, error => {
    report("Canalul nu a putut fi blocat impreuna cu thread-urile; se blocheaza doar canalul", { error: errorMessage(error) });
    return false;
  });
  if (!threadsClosed) await edit(everyoneId, { SendMessages: false }, lockReason());
  const roles = await closeRoles(guild, channel, everyoneId, edit, report);
  return {
    locked: true,
    previousSendMessages,
    previousAccess: { threads: threadsClosed ? { previous: previousThreadMessages } : null, roles }
  };
}

async function reopenRoles(guild: unknown, channel: unknown, roles: readonly RoleWritingAccess[], edit: OverwriteEdit): Promise<void> {
  for (const access of roles) {
    if (!guildRole(guild, access.roleId)) continue;
    const current = overwriteOf(channel, access.roleId);
    const fields = writingFields({
      roleId: access.roleId,
      sendMessages: access.sendMessages && !overwriteDenies(current, "SendMessages"),
      threadMessages: access.threadMessages && !overwriteDenies(current, "SendMessagesInThreads")
    }, true);
    if (Object.keys(fields).length > 0) await edit(access.roleId, fields, unlockReason());
  }
}

export async function unlockRaidChannel(
  guild: unknown,
  channel: unknown,
  previous: { sendMessages: boolean | null; access: LockedChannelAccess | null; lockedManually: boolean }
): Promise<boolean> {
  if (isThread(channel)) return unlockThread(channel, previous.sendMessages);
  const edit = asyncMethodOf(recordOf(channel).permissionOverwrites, "edit");
  const everyoneId = everyoneRoleId(guild);
  if (!edit || !everyoneId) return false;
  if (previous.access) await reopenRoles(guild, channel, previous.access.roles, edit);
  const everyoneFields = {
    ...(previous.lockedManually ? {} : { SendMessages: previous.sendMessages }),
    ...(previous.access?.threads ? { SendMessagesInThreads: previous.access.threads.previous } : {})
  };
  if (Object.keys(everyoneFields).length > 0) await edit(everyoneId, everyoneFields, unlockReason());
  return true;
}
