import { numberOrNull } from "../../shared/unknownValues.js";
import { resolveDocument, type ModerationGuildModel } from "./moderationModel.js";
import { moderationRecords, warningRecords, type ModerationRecord, type WarningRecord } from "./moderationRecords.js";

export type GuildModerationState = {
  moderationTimeouts: ModerationRecord[];
  moderationMutes: ModerationRecord[];
  moderationWarnings: WarningRecord[];
  moderationWarnBanLimit: number;
};

async function cleanupGuild(model: ModerationGuildModel, guildId: string, now = new Date()): Promise<void> {
  await model.updateOne(
    { _id: guildId },
    {
      $pull: {
        moderationTimeouts: { expiresAt: { $ne: null, $lte: now } },
        moderationMutes: { expiresAt: { $ne: null, $lte: now } }
      }
    }
  );
}

export async function getModerationState(model: ModerationGuildModel, guildId: string): Promise<GuildModerationState> {
  await cleanupGuild(model, guildId);
  const state = await resolveDocument(model.findOne({ _id: guildId }));
  return {
    moderationTimeouts: moderationRecords(state?.moderationTimeouts),
    moderationMutes: moderationRecords(state?.moderationMutes),
    moderationWarnings: warningRecords(state?.moderationWarnings),
    moderationWarnBanLimit: numberOrNull(state?.moderationWarnBanLimit) ?? 0
  };
}
