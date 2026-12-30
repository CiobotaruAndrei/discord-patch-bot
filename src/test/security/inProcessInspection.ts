import { createUntrustedContentInspection } from "../../features/threat-inspection/untrustedContentInspection.js";

export const { inspect: inspectContent } = createUntrustedContentInspection({ coverageGaps: { uninspectableFormat: () => undefined, analysisBlindSpot: () => undefined }, isolated: null });
