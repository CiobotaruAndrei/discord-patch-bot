import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import { localMoment } from "../../shared/localDay.js";

export const DEFAULT_DIGEST_HOUR = 9;
export const DIGEST_PENDING_MAX_AGE_MS = 48 * 60 * 60 * 1000;

type DigestSettings = Pick<GuildSettings, "digestEnabled" | "digestChannelId" | "digestHour" | "digestLastSentDay" | "timezone">;

export function deliversByDigest(settings: Pick<DigestSettings, "digestEnabled" | "digestChannelId">): boolean {
  return settings.digestEnabled === true && Boolean(settings.digestChannelId);
}

export function digestTimeZone(settings: Pick<DigestSettings, "timezone"> | null | undefined): string {
  return settings?.timezone || "UTC";
}

export function dueDigestDay(settings: DigestSettings, at: Date): string | null {
  if (!deliversByDigest(settings)) return null;
  const now = localMoment(at, digestTimeZone(settings));
  const hour = settings.digestHour ?? DEFAULT_DIGEST_HOUR;
  return now.hour >= hour && settings.digestLastSentDay !== now.day ? now.day : null;
}

export function firstDigestToday(hour: number, timeZone: string, at: Date): { today: boolean; day: string } {
  const now = localMoment(at, timeZone);
  return { today: now.hour < hour, day: now.day };
}
