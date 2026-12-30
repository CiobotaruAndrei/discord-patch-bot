"use strict";

import { type FailureLog } from "../../shared/failureLog.js";
import { createPermissionRequestRepository } from "../moderation-guard/permissionRequestRepository.js";

import type { GuardedDelegationGate } from "./permissionDelegationContext.js";
import type { PermissionRequestModelLike } from "../moderation-guard/permissionRequestRepository.js";

interface ModerationGuardGateDeps {
  PermissionRequestModel: PermissionRequestModelLike;
  failures: FailureLog;
  readGuildSettings: (guildId: string) => Promise<{ moderationGuardEnabled?: boolean } | null>;
  isRaidConfirmed?: (guildId: string) => Promise<boolean>;
}

export function createModerationGuardGate(deps: ModerationGuardGateDeps): GuardedDelegationGate {
  const { failures } = deps;
  const requests = createPermissionRequestRepository(deps.PermissionRequestModel, failures);

  return {
    async readSituation(guildId) {
      let settings: { moderationGuardEnabled?: boolean } | null;
      try {
        settings = await deps.readGuildSettings(guildId);
      } catch (error: unknown) {
        failures.note("readGuildSettings", error, guildId);
        return { guardEnabled: false, raidConfirmed: false, unavailable: true };
      }
      const raidConfirmed = deps.isRaidConfirmed ? await deps.isRaidConfirmed(guildId).catch(failures.instead("isRaidConfirmed", false, guildId)) : false;
      return { guardEnabled: settings?.moderationGuardEnabled === true, raidConfirmed };
    },
    async consumeApproval(guildId, requesterId, permissions, targetId) {
      return requests.consume(guildId, "permission-grant", requesterId, {
        target: targetId,
        action: "grant",
        permissions: [...permissions]
      });
    }
  };
}
