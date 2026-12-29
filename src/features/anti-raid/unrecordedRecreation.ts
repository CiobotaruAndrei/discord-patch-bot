import { SnowflakeUtil } from "discord.js";

import { remapChannelId } from "./raidSnapshotTypes.js";
import type { CurrentServerState, RaidSnapshot, RecoveryOperation, ResourceRemap } from "./raidSnapshotTypes.js";

export function findUnrecordedRecreation(
  operation: RecoveryOperation,
  snapshot: RaidSnapshot,
  current: CurrentServerState,
  recorded: readonly ResourceRemap[]
): string | null {
  const { kind, resourceId, startedAt } = operation;
  if (!startedAt) return null;
  const known = new Set([
    ...snapshot.channels.map(channel => channel.channelId), ...snapshot.roles.map(role => role.roleId),
    ...snapshot.webhooks.map(webhook => webhook.webhookId), ...recorded.map(entry => entry.nextId)
  ]);
  const madeByThisOperation = (id: string): boolean => !known.has(id) && SnowflakeUtil.timestampFrom(id) >= startedAt.getTime();

  if (kind === "recreate-channel") {
    const saved = snapshot.channels.find(channel => channel.channelId === resourceId);
    return current.channels?.find(channel => madeByThisOperation(channel.channelId)
      && channel.name === saved?.name && channel.channelType === saved.channelType)?.channelId ?? null;
  }
  if (kind === "recreate-role") {
    const saved = snapshot.roles.find(role => role.roleId === resourceId);
    return current.roles?.find(role => madeByThisOperation(role.roleId) && role.name === saved?.name)?.roleId ?? null;
  }
  if (kind === "recreate-webhook") {
    const saved = snapshot.webhooks.find(webhook => webhook.webhookId === resourceId);
    return current.webhooks?.find(webhook => madeByThisOperation(webhook.webhookId)
      && webhook.name === saved?.name && webhook.channelId === remapChannelId(saved.channelId, recorded))?.webhookId ?? null;
  }
  return null;
}
