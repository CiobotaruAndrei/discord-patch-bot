import { SnowflakeUtil } from "discord.js";

import type { CurrentServerState, RaidSnapshot, RecoveryScope, ResourceRemap } from "./raidSnapshotTypes.js";

type CreatedByParticipant = (kind: "channel" | "role", resourceId: string, since: Date, participantIds: readonly string[]) => Promise<boolean>;

export async function withUnrecordedCreations(
  scope: RecoveryScope,
  snapshot: RaidSnapshot,
  current: CurrentServerState,
  recreated: readonly ResourceRemap[],
  createdByParticipant: CreatedByParticipant
): Promise<RecoveryScope> {
  const participantIds = scope.participantIds ?? [];
  if (participantIds.length === 0) return scope;
  const since = snapshot.capturedAt;
  const explained = new Set([
    ...snapshot.channels.map(channel => channel.channelId), ...snapshot.roles.map(role => role.roleId), ...recreated.map(entry => entry.nextId),
    ...(scope.createdChannelIds ?? []), ...(scope.createdRoleIds ?? [])
  ]);
  const byParticipants = async (kind: "channel" | "role", ids: readonly string[]): Promise<string[]> => {
    const found: string[] = [];
    for (const id of ids) {
      if (explained.has(id) || !/^\d+$/.test(id) || SnowflakeUtil.timestampFrom(id) < since.getTime()) continue;
      if (await createdByParticipant(kind, id, since, participantIds)) found.push(id);
    }
    return found;
  };
  return {
    ...scope,
    createdChannelIds: [...(scope.createdChannelIds ?? []), ...await byParticipants("channel", current.channelIds)],
    createdRoleIds: [...(scope.createdRoleIds ?? []), ...await byParticipants("role", current.roleIds)]
  };
}
