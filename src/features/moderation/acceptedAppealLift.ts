import { timeNow } from "../../shared/clock.js";
import { isMemberMissingError } from "../../shared/errors.js";
import { tr } from "../../shared/language/botLanguage.js";
import { attributeReason } from "./moderationAttribution.js";
import type { ModerationCase, ModerationCaseRepository } from "./moderationCaseRepository.js";
import type { ModerationGuild } from "./moderationInteractionAdapters.js";
import type { ModerationGuildModel } from "./moderationModel.js";
import { liftRecordedBan } from "./recordedBan.js";
import { findModerationRecordsForUser } from "./moderationStateReader.js";
import { removeModeration } from "./sanctionRepository.js";
import { removeWarningById } from "./warningRepository.js";

export type AppealLift = "lifted" | "inactive" | "on-return";

interface AppealLiftDeps {
  cases: ModerationCaseRepository;
  GuildModel: ModerationGuildModel;
}

export function createAcceptedAppealLift({ cases, GuildModel }: AppealLiftDeps) {
  async function liftBan(guild: ModerationGuild, record: ModerationCase, reason: string | undefined): Promise<AppealLift> {
    if (!guild.bans) throw new Error("Botul nu poate citi ban-urile serverului.");
    const lifted = await liftRecordedBan(cases, guild.bans, record, reason);
    await cases.cancelPlannedUnban(record._id);
    return lifted ? "lifted" : "inactive";
  }

  async function liftTimeout(guild: ModerationGuild, record: ModerationCase, sanction: "timeout" | "mute", reason: string | undefined): Promise<AppealLift> {
    const active = (await findModerationRecordsForUser(GuildModel, record.guildId, record.userId))[sanction];
    if (!active?.expiresAt || active.expiresAt.getTime() !== record.expiresAt?.getTime()) return "inactive";
    const member = await guild.members.fetch(record.userId).catch((error: unknown) => {
      if (isMemberMissingError(error)) return null;
      throw error;
    });
    if (member) {
      if (!member.timeout) throw new Error("Botul nu poate ridica timeout-ul acestui membru.");
      await member.timeout(null, reason);
    }
    await removeModeration(GuildModel, record.guildId, sanction === "timeout" ? "moderationTimeouts" : "moderationMutes", record.userId);
    if (member) return "lifted";
    return active.expiresAt.getTime() > timeNow() ? "on-return" : "inactive";
  }

  return async function liftAppealed(guild: ModerationGuild, record: ModerationCase, moderatorId: string): Promise<AppealLift> {
    const reason = attributeReason(tr`Contestatie acceptata`, moderatorId);
    switch (record.sanction) {
      case "ban":
        return liftBan(guild, record, reason);
      case "timeout":
      case "mute":
        return liftTimeout(guild, record, record.sanction, reason);
      case "warn":
        return record.warningId && await removeWarningById(GuildModel, record.guildId, record.warningId) ? "lifted" : "inactive";
      case "kick":
        return "lifted";
    }
  };
}
