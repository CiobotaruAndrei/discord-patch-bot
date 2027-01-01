import { isBanMissingError } from "../../shared/errors.js";
import type { ModerationCase, ModerationCaseRepository } from "./moderationCaseRepository.js";

export interface GuildBans {
  fetch?(options: { user: string; force: boolean }): Promise<{ reason?: string | null }>;
  remove(userId: string, reason?: string): Promise<unknown>;
}

async function isStillTheRecordedBan(cases: Pick<ModerationCaseRepository, "newestBansOf">, bans: GuildBans, record: ModerationCase): Promise<boolean> {
  const recorded = await cases.newestBansOf(record.guildId, record.userId);
  if (!bans.fetch) return recorded[0]?._id === record._id;
  const currentReason = (await bans.fetch({ user: record.userId, force: true })).reason ?? "";
  const lastConfirmed = recorded.find(({ banReason }) => banReason !== null);
  const mayStillRun = lastConfirmed?.liftAt !== null || (lastConfirmed._id === record._id && lastConfirmed.expiresAt === null);
  const inForce = lastConfirmed?.banReason === currentReason && mayStillRun ? lastConfirmed : recorded[0];
  return inForce?._id === record._id && (inForce.banReason ?? currentReason) === currentReason;
}

export async function liftRecordedBan(cases: Pick<ModerationCaseRepository, "newestBansOf">, bans: GuildBans, record: ModerationCase, reason: string | undefined): Promise<boolean> {
  try {
    if (!(await isStillTheRecordedBan(cases, bans, record))) return false;
    await bans.remove(record.userId, reason);
    return true;
  } catch (error: unknown) {
    if (isBanMissingError(error)) return false;
    throw error;
  }
}
