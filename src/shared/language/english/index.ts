import commands from "./commands.json" with { type: "json" };
import community from "./community.json" with { type: "json" };
import notifications from "./notifications.json" with { type: "json" };

import security from "./security.json" with { type: "json" };

export const ENGLISH_TEXTS: Readonly<Record<string, string>> = { ...notifications, ...commands, ...community, ...security };
