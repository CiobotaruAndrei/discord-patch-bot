import { SnowflakeUtil } from "discord.js";

import { remapChannelId } from "./raidSnapshotTypes.js";
import type { CurrentServerState, RaidSnapshot, RecoveryOperation, ResourceRemap } from "./raidSnapshotTypes.js";

export type RecreatedKind = "channel" | "role" | "webhook";

interface RecreationCandidates {
  kind: RecreatedKind;
  ids: string[];
}

function sameLooking(operation: RecoveryOperation, snapshot: RaidSnapshot, current: CurrentServerState, recorded: readonly ResourceRemap[]): RecreationCandidates | null {
  const { kind, resourceId } = operation;
  if (kind === "recreate-channel") {
    const saved = snapshot.channels.find(channel => channel.channelId === resourceId);
    const alike = current.channels?.filter(channel => channel.name === saved?.name && channel.channelType === saved.channelType) ?? [];
    return { kind: "channel", ids: alike.map(channel => channel.channelId) };
  }
  if (kind === "recreate-role") {
    const saved = snapshot.roles.find(role => role.roleId === resourceId);
    return { kind: "role", ids: current.roles?.filter(role => role.name === saved?.name).map(role => role.roleId) ?? [] };
  }
  if (kind === "recreate-webhook") {
    const saved = snapshot.webhooks.find(webhook => webhook.webhookId === resourceId);
    const alike = current.webhooks?.filter(webhook => webhook.name === saved?.name && webhook.channelId === remapChannelId(saved.channelId, recorded)) ?? [];
    return { kind: "webhook", ids: alike.map(webhook => webhook.webhookId) };
  }
  return null;
}

export async function findUnrecordedRecreation(
  operation: RecoveryOperation,
  snapshot: RaidSnapshot,
  current: CurrentServerState,
  recorded: readonly ResourceRemap[],
  createdByBot: (kind: RecreatedKind, resourceId: string, since: Date) => Promise<boolean | null>
): Promise<{ id: string | null; uncertain: boolean }> {
  const { startedAt } = operation;
  const candidates = startedAt ? sameLooking(operation, snapshot, current, recorded) : null;
  if (!startedAt || !candidates) return { id: null, uncertain: false };
  const known = new Set([
    ...snapshot.channels.map(channel => channel.channelId), ...snapshot.roles.map(role => role.roleId),
    ...snapshot.webhooks.map(webhook => webhook.webhookId), ...recorded.map(entry => entry.nextId)
  ]);
  let uncertain = false;
  for (const id of candidates.ids) {
    if (known.has(id) || SnowflakeUtil.timestampFrom(id) < startedAt.getTime()) continue;
    const own = await createdByBot(candidates.kind, id, startedAt);
    if (own) return { id, uncertain: false };
    if (own === null) uncertain = true;
  }
  return { id: null, uncertain };
}
