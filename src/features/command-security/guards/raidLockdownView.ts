"use strict";

import { PermissionFlagsBits } from "discord.js";

import type { ProtectedOverwrite, ProtectedResourceSnapshot } from "./protectedResourceTypes.js";

const ROLE_OVERWRITE = 0;
const MEMBER_OVERWRITE = 1;
const LOCKED = PermissionFlagsBits.SendMessages;
const ALERTS = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages;

export interface RaidLockdownIdentities {
  everyoneRoleId: string;
  selfBotId?: string | null;
}

function overwriteOf(snapshot: ProtectedResourceSnapshot, id: string, type: number): ProtectedOverwrite {
  return snapshot.overwrites.find(entry => entry.id === id) ?? { id, type, allow: "0", deny: "0" };
}

export function withRaidLockdown(
  expected: ProtectedResourceSnapshot,
  current: ProtectedResourceSnapshot,
  identities: RaidLockdownIdentities
): ProtectedResourceSnapshot {
  const kept: ProtectedOverwrite[] = [];
  const locked = BigInt(overwriteOf(current, identities.everyoneRoleId, ROLE_OVERWRITE).deny) & LOCKED;
  if (locked !== 0n) {
    const before = overwriteOf(expected, identities.everyoneRoleId, ROLE_OVERWRITE);
    kept.push({
      ...before,
      allow: (BigInt(before.allow) & ~locked).toString(),
      deny: (BigInt(before.deny) | locked).toString()
    });
  }
  const botId = identities.selfBotId;
  const granted = botId ? BigInt(overwriteOf(current, botId, MEMBER_OVERWRITE).allow) & ALERTS : 0n;
  if (botId && granted !== 0n) {
    const before = overwriteOf(expected, botId, MEMBER_OVERWRITE);
    kept.push({
      ...before,
      allow: (BigInt(before.allow) | granted).toString(),
      deny: (BigInt(before.deny) & ~granted).toString()
    });
  }
  if (kept.length === 0) return expected;
  const keptIds = new Set(kept.map(entry => entry.id));
  return {
    ...expected,
    overwrites: [...expected.overwrites.filter(entry => !keptIds.has(entry.id)), ...kept]
      .sort((left, right) => left.id.localeCompare(right.id))
  };
}
