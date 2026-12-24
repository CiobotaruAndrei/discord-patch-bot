import type { RuntimePorts } from "../../app/appRuntimeContracts.js";

export function stubRuntimePorts(): RuntimePorts {
  return {
    mongo: { guildConfig: { sweepExpired() { return undefined; } } },
    sources: { deals: { sweepEnrichedCache() { return undefined; } } }
  };
}
