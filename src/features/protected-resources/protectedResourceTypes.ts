"use strict";

import { isOneOf } from "../../shared/unknownValues.js";
import type { ProtectedResourceSnapshot } from "../resource-state/resourceState.js";
import type { RestoredTarget } from "./protectedResourcePrevention.js";

export const PROTECTED_RESOURCE_TYPES = ["channel", "category", "role"] as const;
export type ProtectedResourceType = (typeof PROTECTED_RESOURCE_TYPES)[number];

export function isProtectedResourceType(value: string) {
  return isOneOf(PROTECTED_RESOURCE_TYPES, value);
}

export interface ProtectedResourceRecord {
  _id: string;
  guildId: string;
  resourceId: string;
  type: ProtectedResourceType;
  addedBy: string;
  addedAt: Date;
  snapshot: ProtectedResourceSnapshot;
  snapshotAt: Date;
  degraded: boolean;
  degradedReasons: string[];
  preventionApplied: boolean;
  preventionTargets?: readonly RestoredTarget[];
  lastRestoredAt: Date | null;
  recreatedFromId: string | null;
  deletedDuringRaidAt?: Date | null;
  ownerInterventionAt?: Date | null;
}
