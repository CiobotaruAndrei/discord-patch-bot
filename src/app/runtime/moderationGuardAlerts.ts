"use strict";

import { shownText, type TextPerLanguage } from "../../shared/language/botLanguage.js";

interface ModerationGuardAlertsDeps {
  readSettings(guildId: string): Promise<{ moderationGuardEnabled?: boolean; permissionRequestChannelId?: string | null } | null>;
  publish(guildId: string, message: string): Promise<unknown>;
  adminAlert(kind: string, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string): Promise<unknown>;
}

export function createModerationGuardAlerts(deps: ModerationGuardAlertsDeps): ModerationGuardAlertsDeps["adminAlert"] {
  return async (kind, title, body, guildId, subject) => {
    const settings = guildId ? await deps.readSettings(guildId).catch(() => null) : null;
    if (!guildId || !settings?.moderationGuardEnabled || !settings.permissionRequestChannelId) {
      return deps.adminAlert(kind, title, body, guildId, subject);
    }
    return deps.publish(guildId, `**${shownText(title)}**\n${shownText(body)}`).catch(() => undefined);
  };
}
