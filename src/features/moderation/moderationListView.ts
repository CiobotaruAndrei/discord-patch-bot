"use strict";

import { timeNow } from "../../shared/clock.js";
import type { ModerationRecord, WarningRecord } from "./moderationRecords.js";
import { tr } from "../../shared/language/botLanguage.js";
import { discordTime } from "../../shared/discordMoment.js";

export function mention(userId: string | null | undefined, name?: string): string {
  if (!userId) return name ?? tr`membru necunoscut`;
  return name ? `${name} (<@${userId}>)` : `<@${userId}>`;
}

export function formatModerationRecord(record: ModerationRecord, now: number = timeNow()): string {
  const expiryDate = record.expiresAt ? new Date(record.expiresAt) : null;
  const expiry = expiryDate ? `${discordTime(expiryDate, "F")} (${discordTime(expiryDate, "R")})` : "permanent";
  const remaining = expiryDate ? Math.max(0, expiryDate.getTime() - now) : null;
  const remainingLabel = remaining === null ? "permanent" : remaining >= 3_600_000 ? `${Math.ceil(remaining / 3_600_000)}h` : `${Math.ceil(remaining / 60_000)}m`;
  const reason = record.reason && record.reason.trim() ? record.reason.trim() : "-";
  return tr`${mention(record.userId, record.username)} | ID ${record.userId} | aplicat de <@${record.moderatorId}> la ${discordTime(record.appliedAt, "F")} (${discordTime(record.appliedAt, "R")}) | expira ${expiry} | ramas ${remainingLabel} | motiv: ${reason}`;
}

export function summarizeWarnings(warnings: readonly WarningRecord[]): string[] {
  const totalsByUser = new Map<string, { userId: string; username?: string; count: number; lastWarnedAt: number }>();
  for (const warning of warnings) {
    const warnedAt = new Date(warning.warnedAt).getTime();
    const entry = totalsByUser.get(warning.userId);
    if (!entry) {
      totalsByUser.set(warning.userId, { userId: warning.userId, username: warning.username, count: 1, lastWarnedAt: warnedAt });
    } else {
      entry.count += 1;
      if (warnedAt > entry.lastWarnedAt) {
        entry.lastWarnedAt = warnedAt;
        entry.username = warning.username;
      }
    }
  }
  return [...totalsByUser.values()]
    .sort((left, right) => right.count - left.count || right.lastWarnedAt - left.lastWarnedAt)
    .map(entry =>
      tr`${mention(entry.userId, entry.username)} | ${entry.count === 1 ? tr`1 warn activ` : tr`${entry.count} warn-uri active`} | ultimul ${discordTime(entry.lastWarnedAt, "R")}`
    );
}
