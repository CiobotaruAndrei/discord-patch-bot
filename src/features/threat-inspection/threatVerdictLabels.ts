import { type DeferredText, msg } from "../../shared/language/botLanguage.js";
import type { ThreatInspectionResult } from "./threatInspectionService.js";

export const THREAT_VERDICT_LABELS: Record<Exclude<ThreatInspectionResult["verdict"], "safe">, DeferredText> = {
  uncertain: msg("continut neconfirmat"),
  "policy-violation": msg("continut interzis de regulile serverului"),
  "risky-file": msg("fisier riscant"),
  confirmed: msg("amenintare confirmata")
};
