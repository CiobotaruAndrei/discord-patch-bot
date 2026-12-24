"use strict";

import type { SourceRegistryApi } from "./sourceRegistryFactory.js";
import type { SourcePorts } from "./sourceRegistryPorts.js";

export function createSourcePorts(registry: Pick<SourceRegistryApi, "cleanEnrichedCache">): SourcePorts {
  return { deals: { sweepEnrichedCache: () => registry.cleanEnrichedCache() } };
}
