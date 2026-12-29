import { createUntrustedContentInspection } from "../../features/threat-inspection/untrustedContentInspection.js";

export const { inspect: inspectContent } = createUntrustedContentInspection({ isolated: null });
