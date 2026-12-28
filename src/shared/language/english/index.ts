import adminAlerts from "./adminAlerts.json" with { type: "json" };
import auditReasons from "./auditReasons.json" with { type: "json" };
import commands from "./commands.json" with { type: "json" };
import community from "./community.json" with { type: "json" };
import help from "./help.json" with { type: "json" };
import notifications from "./notifications.json" with { type: "json" };
import security from "./security.json" with { type: "json" };
import slash from "./slash.json" with { type: "json" };

export const ENGLISH_TEXTS: Readonly<Record<string, string>> = { ...notifications, ...commands, ...community, ...security, ...help, ...slash, ...adminAlerts, ...auditReasons };
