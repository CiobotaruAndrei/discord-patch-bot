import { isBanMissingError } from "../../shared/errors.js";
import type { ModerationCase, ModerationCaseRepository } from "./moderationCaseRepository.js";

export interface GuildBans {
  fetch?: (options: { user: string; force: boolean }) => Promise<{ reason?: string | null }>;
  remove: (userId: string, reason?: string) => Promise<unknown>;
}

async function isStillTheRecordedBan(cases: Pick<ModerationCaseRepository, "isNewestBan">, bans: GuildBans, record: ModerationCase): Promise<boolean> {
  if (!(await cases.isNewestBan(record))) return false;
  if (record.banReason === null || !bans.fetch) return true;
  const current = await bans.fetch({ user: record.userId, force: true });
  return (current.reason ?? "") === record.banReason;
}

export async function liftRecordedBan(cases: Pick<ModerationCaseRepository, "isNewestBan">, bans: GuildBans, record: ModerationCase, reason: string | undefined): Promise<boolean> {
  try {
    if (!(await isStillTheRecordedBan(cases, bans, record))) return false;
    await bans.remove(record.userId, reason);
    return true;
  } catch (error: unknown) {
    if (isBanMissingError(error)) return false;
    throw error;
  }
}
