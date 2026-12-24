import { emptyProtections, RAID_SNAPSHOT_VERSION } from "../../features/command-security/anti-raid/raidSnapshotTypes.js";
import type { RaidSnapshot } from "../../features/command-security/anti-raid/raidSnapshotTypes.js";
import type { ProtectedResourceSnapshot } from "../../features/command-security/guards/protectedResourceTypes.js";

export function emptyRaidSnapshot(capturedAt: Date): RaidSnapshot {
  return {
    version: RAID_SNAPSHOT_VERSION,
    capturedAt,
    channels: [],
    roles: [],
    webhooks: [],
    invites: [],
    protections: emptyProtections()
  };
}

export function emptyResourceSnapshot(): ProtectedResourceSnapshot {
  return {
    name: "",
    position: null,
    parentId: null,
    topic: null,
    nsfw: null,
    rateLimitPerUser: null,
    bitrate: null,
    userLimit: null,
    channelType: null,
    permissions: null,
    color: null,
    hoist: null,
    mentionable: null,
    overwrites: []
  };
}
