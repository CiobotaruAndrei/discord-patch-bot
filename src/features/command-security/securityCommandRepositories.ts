"use strict";

import { createAdProtectionRepository } from "./guards/adProtectionRepository.js";
import { createPermissionRequestRepository } from "./permissions-and-delegation/permissionRequestRepository.js";
import { createRaidIncidentRepository } from "./anti-raid/antiRaidIncidentRepository.js";

import type { AdProtectionRepository } from "./guards/adProtectionRepository.js";
import type { PermissionRequestRepository } from "./permissions-and-delegation/permissionRequestRepository.js";
import type { RaidIncidentRepository } from "./anti-raid/antiRaidIncidentRepository.js";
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
      ? createPermissionRequestRepository(target.PermissionRequestModel)
      : undefined,
    raidIncidents: target.RaidIncidentModel
      ? createRaidIncidentRepository(target.RaidIncidentModel)
      : undefined
  };
}
