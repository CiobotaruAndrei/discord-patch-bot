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
  adRequests: AdProtectionRepository;
  guardRequests: PermissionRequestRepository;
  raidIncidents: RaidIncidentRepository;
}

export function securityRepositories(target: SecurityDeps): SecurityRepositories {
  return {
    adRequests: createAdProtectionRepository(target.AdRequestModel, target.AdAttemptModel),
    guardRequests: createPermissionRequestRepository(target.PermissionRequestModel, createFailureLog(target.logger, "PERMISSION_REQUEST")),
    raidIncidents: createRaidIncidentRepository(target.RaidIncidentModel)
  };
}
