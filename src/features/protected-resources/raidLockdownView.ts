"use strict";

import { PermissionFlagsBits } from "discord.js";

import type { ProtectedOverwrite, ProtectedResourceSnapshot } from "../resource-state/resourceState.js";

export const ROLE_OVERWRITE = 0;
const MEMBER_OVERWRITE = 1;
const LOCKED = PermissionFlagsBits.SendMessages | PermissionFlagsBits.SendMessagesInThreads;
const ALERTS = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages;

interface RaidLockdownIdentities {
  everyoneRoleId: string | null;
  selfBotId?: string | null;
}

function overwriteOf(snapshot: ProtectedResourceSnapshot, id: string, type: number): ProtectedOverwrite {
  return snapshot.overwrites.find(entry => entry.id === id) ?? { id, type, allow: "0", deny: "0" };
}

function rolesClosedByLockdown(expected: ProtectedResourceSnapshot, current: ProtectedResourceSnapshot, everyoneRoleId: string): ProtectedOverwrite[] {
  return expected.overwrites.flatMap(before => {
    if (before.type !== ROLE_OVERWRITE || before.id === everyoneRoleId) return [];
    const withdrawn = BigInt(before.allow) & LOCKED & ~BigInt(overwriteOf(current, before.id, ROLE_OVERWRITE).allow);
    return withdrawn === 0n ? [] : [{ ...before, allow: (BigInt(before.allow) & ~withdrawn).toString() }];
  });
}

export function withRaidLockdown(
  expected: ProtectedResourceSnapshot,
  current: ProtectedResourceSnapshot,
  identities: RaidLockdownIdentities
): ProtectedResourceSnapshot {
  const kept: ProtectedOverwrite[] = [];
  const everyoneId = identities.everyoneRoleId;
  const locked = everyoneId ? BigInt(overwriteOf(current, everyoneId, ROLE_OVERWRITE).deny) & LOCKED : 0n;
  if (everyoneId && locked !== 0n) {
    const before = overwriteOf(expected, everyoneId, ROLE_OVERWRITE);
    kept.push({
      ...before,
      allow: (BigInt(before.allow) & ~locked).toString(),
      deny: (BigInt(before.deny) | locked).toString()
    });
    kept.push(...rolesClosedByLockdown(expected, current, everyoneId));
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
