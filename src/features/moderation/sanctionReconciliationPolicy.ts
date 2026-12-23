import type { ModerationRecord } from "./moderationRecords.js";

export interface SanctionRemovals {
  timeoutUserIds: string[];
  muteUserIds: string[];
}

export function planSanctionRemovals(
  timeouts: readonly ModerationRecord[],
  mutes: readonly ModerationRecord[],
  activeInDiscord: ReadonlySet<string>,
  presentInGuild: ReadonlySet<string>
): SanctionRemovals {
  const timeoutByUser = new Map(timeouts.map(record => [record.userId, record]));
  const muteByUser = new Map(mutes.map(record => [record.userId, record]));
  const timeoutUserIds: string[] = [];
  const muteUserIds: string[] = [];
  for (const userId of new Set([...timeoutByUser.keys(), ...muteByUser.keys()])) {
    const timeout = timeoutByUser.get(userId);
    const mute = muteByUser.get(userId);
    if (!presentInGuild.has(userId)) continue;
    if (!activeInDiscord.has(userId)) {
      if (timeout) timeoutUserIds.push(userId);
      if (mute) muteUserIds.push(userId);
      continue;
    }
    if (!timeout || !mute) continue;
    if (timeout.appliedAt.getTime() >= mute.appliedAt.getTime()) muteUserIds.push(userId);
    else timeoutUserIds.push(userId);
  }
  return { timeoutUserIds, muteUserIds };
}
