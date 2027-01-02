"use strict";

import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import { type FailureLog } from "../../shared/failureLog.js";
import type { RepeatedNotices } from "../../features/threat-inspection/repeatedNotices.js";
import { shownText, type TextPerLanguage } from "../../shared/language/botLanguage.js";

interface ModerationGuardAlertsDeps {
  notices: RepeatedNotices;
  failures: FailureLog;
  readSettings: (guildId: string) => Promise<{ moderationGuardEnabled?: boolean; permissionRequestChannelId?: string | null } | null>;
  publish: (guildId: string, message: string) => Promise<unknown>;
  adminAlert: (kind: AdminAlertKind, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string) => Promise<unknown>;
}

export function createModerationGuardAlerts(deps: ModerationGuardAlertsDeps): ModerationGuardAlertsDeps["adminAlert"] {
  const { failures } = deps;
  return async (kind, title, body, guildId, subject) => {
    const settings = guildId ? await deps.readSettings(guildId).catch(failures.instead("readSettings", null, guildId)) : null;
    if (!guildId || !settings?.moderationGuardEnabled || !settings.permissionRequestChannelId) {
      return deps.adminAlert(kind, title, body, guildId, subject);
    }
    const notice = deps.notices.noticeFor(guildId, [[kind, subject].filter(Boolean).join(":")]);
    if (notice.repeated) return undefined;
    return deps.publish(guildId, `**${shownText(title)}**\n${shownText(body)}`).catch((error: unknown) => {
      notice.release();
      failures.note("publish", error, guildId);
    });
  };
}
