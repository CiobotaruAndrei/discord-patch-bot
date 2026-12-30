"use strict";

import type { ExpiringMemory } from "../../shared/expiringMemory.js";
import type { DlcCacheEntry, NormalizedUpdate } from "../../sources/sourceTypes.js";

export interface CommandRuntimeCache {
  single: ExpiringMemory<NormalizedUpdate>;
  dlc: ExpiringMemory<DlcCacheEntry>;
}

export interface CommandCacheSizes {
  single: number;
  dlc: number;
  updatesValid: boolean;
  dealsCurrenciesValid: number;
  userCooldowns: number;
}
