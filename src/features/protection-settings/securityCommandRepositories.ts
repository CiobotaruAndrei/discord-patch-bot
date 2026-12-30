"use strict";

import { createFailureLog } from "../../shared/failureLog.js";
import { createAdProtectionRepository } from "../ad-protection/adProtectionRepository.js";
import { createPermissionRequestRepository } from "../moderation-guard/permissionRequestRepository.js";
import { createRaidIncidentRepository } from "../anti-raid/antiRaidIncidentRepository.js";

import type { AdProtectionRepository } from "../ad-protection/adProtectionRepository.js";
import type { PermissionRequestRepository } from "../moderation-guard/permissionRequestRepository.js";
import type { RaidIncidentRepository } from "../anti-raid/antiRaidIncidentRepository.js";
import type { SecurityDeps } from "./securityInteractionContracts.js";

export interface SecurityRepositories {
  adRequests: AdProtectionRepository | undefined;
  guardRequests: PermissionRequestRepository | undefined;
  raidIncidents: RaidIncidentRepository | undefined;
}

export function securityRepositories(target: SecurityDeps): SecurityRepositories {
  return {
    adRequests: target.AdRequestModel && target.AdAttemptModel
      ? createAdProtectionRepository(target.AdRequestModel, target.AdAttemptModel)
      : undefined,
    guardRequests: target.PermissionRequestModel
      ? createPermissionRequestRepository(target.PermissionRequestModel, createFailureLog(target.logger, "PERMISSION_REQUEST"))
      : undefined,
    raidIncidents: target.RaidIncidentModel
      ? createRaidIncidentRepository(target.RaidIncidentModel)
      : undefined
  };
}
