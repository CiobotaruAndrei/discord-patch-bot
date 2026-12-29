import { numberOrNull } from "../../shared/unknownValues.js";
import { resolveDocument, type ModerationGuildModel } from "./moderationModel.js";
import { moderationRecords, warningRecords, type ModerationRecord, type WarningRecord } from "./moderationRecords.js";
import { cleanupExpiredSanctions } from "./sanctionRepository.js";

export type GuildModerationState = {
  moderationTimeouts: ModerationRecord[];
  moderationMutes: ModerationRecord[];
  moderationWarnings: WarningRecord[];
  moderationWarnBanLimit: number;
};

export async function getModerationState(model: ModerationGuildModel, guildId: string): Promise<GuildModerationState> {
  await cleanupExpiredSanctions(model, guildId);
  const state = await resolveDocument(model.findOne({ _id: guildId }));
  return {
    moderationTimeouts: moderationRecords(state?.moderationTimeouts),
    moderationMutes: moderationRecords(state?.moderationMutes),
    moderationWarnings: warningRecords(state?.moderationWarnings),
    moderationWarnBanLimit: numberOrNull(state?.moderationWarnBanLimit) ?? 0
  };
}

export async function findModerationRecordsForUser(
  model: ModerationGuildModel,
  guildId: string,
  userId: string
): Promise<{ timeout: ModerationRecord | null; mute: ModerationRecord | null }> {
  const state = await getModerationState(model, guildId);
  return {
    timeout: state.moderationTimeouts.find(record => record.userId === userId) ?? null,
    mute: state.moderationMutes.find(record => record.userId === userId) ?? null
  };
}
