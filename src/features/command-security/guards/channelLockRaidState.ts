"use strict";

import type { LockedChannelPermissionState } from "../../guild-config/guildConfigRepository.js";
import type { RaidIncidentRepository } from "../anti-raid/antiRaidIncidentRepository.js";

export interface RaidChannelLock {
  incidentId: string;
  previousState: LockedChannelPermissionState;
}

function stateOf(sendMessages: boolean | null): LockedChannelPermissionState {
  if (sendMessages === null) return "inherit";
  return sendMessages ? "allow" : "deny";
}

export async function readRaidChannelLock(
  incidents: Pick<RaidIncidentRepository, "active"> | undefined,
  guildId: string,
  channelId: string | undefined
): Promise<RaidChannelLock | null> {
  const incident = incidents && channelId ? await incidents.active(guildId) : null;
  const locked = incident?.lockedChannels.find(entry => entry.channelId === channelId && !entry.restoredAt);
  return incident && locked ? { incidentId: incident._id, previousState: stateOf(locked.previousSendMessages) } : null;
}
