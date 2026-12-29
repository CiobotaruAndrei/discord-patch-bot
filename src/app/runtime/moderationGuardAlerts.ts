"use strict";

import type { RepeatedNotices } from "../../features/threat-inspection/repeatedNotices.js";
import { shownText, type TextPerLanguage } from "../../shared/language/botLanguage.js";

interface ModerationGuardAlertsDeps {
  notices: RepeatedNotices;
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
    const notice = deps.notices.noticeFor(guildId, [[kind, subject].filter(Boolean).join(":")]);
    if (notice.repeated) return undefined;
    return deps.publish(guildId, `**${shownText(title)}**\n${shownText(body)}`).catch(() => notice.release());
  };
}
