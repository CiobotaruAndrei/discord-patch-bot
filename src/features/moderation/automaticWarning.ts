import { requiredId } from "../../shared/knownIds.js";
import { dateNow } from "../../shared/clock.js";
import { createFailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { randomUUID } from "node:crypto";
import { announceWarningOrBan, type WarnLimitBanOutcome } from "./warnLimitBan.js";
import { errorDetail } from "../../shared/errors.js";
import { fieldAt } from "../../shared/discordGuildReading.js";
import { asyncMethodOf, callMethod } from "../../shared/objectMethods.js";
import { recordOf } from "../../shared/unknownValues.js";
import { createModerationCaseRepository, type ModerationCaseModelLike } from "./moderationCaseRepository.js";
import type { ModerationGuildModel } from "./moderationModel.js";
import { createGuildSanctionNotice } from "./guildSanctionNotice.js";
import { sanctionIntentOf } from "./sanctionIntent.js";
import { createCommandIntents } from "../../shared/unfinishedCommands.js";
import type { OperationJournalModelLike } from "../../shared/operationJournalContracts.js";
import { addWarning } from "./warningRepository.js";

interface AutomaticWarningDeps {
  GuildModel: ModerationGuildModel;
  ModerationCaseModel: ModerationCaseModelLike;
  OperationJournalModel: OperationJournalModelLike;
  readGuild: (guildId: string) => unknown;
  readUsers: () => unknown;
  botUserId: () => string | undefined;
  logger: LoggerFunction;
}

export interface AutomaticWarning {
  count: number;
  limit: number;
  autoBan: WarnLimitBanOutcome;
}

async function canBanMember(guild: unknown, userId: string, unreadable: (error: unknown) => null): Promise<boolean> {
  const members = fieldAt(guild, "members");
  if (callMethod(fieldAt(fieldAt(members, "me"), "permissions"), "has", "BanMembers") === false) return false;
  const member = await asyncMethodOf(members, "fetch")?.(userId).catch(unreadable);
  return recordOf(member).bannable !== false;
}

export function createAutomaticWarning(deps: AutomaticWarningDeps) {
  const failures = createFailureLog(deps.logger, "MODERATION");
  const cases = createModerationCaseRepository(deps.ModerationCaseModel);
  const noticeFor = createGuildSanctionNotice({ ...deps, cases });
  const recorded = createCommandIntents(deps);

  async function saveAndAnnounce(guildId: string, userId: string, username: string, reason: string, warningId: string, warnedAt: Date): Promise<AutomaticWarning | null> {
    const result = await addWarning(deps.GuildModel, guildId, { warningId, userId, username, moderatorId: requiredId(deps.botUserId(), "client.user"), warnedAt })
      .catch((error: unknown) => {
        deps.logger("ERROR", "MODERATION", "Avertismentul automat nu a putut fi salvat", errorDetail(error));
        return null;
      });
    if (!result) return null;
    const guild = deps.readGuild(guildId);
    const notice = noticeFor(guild, guildId, userId);
    const { autoBan } = await announceWarningOrBan({ ...result, warningId, reason, appliedAt: warnedAt }, {
      ...notice,
      canBan: () => canBanMember(guild, userId, failures.instead("members.fetch", null, guildId)),
      ban: async banReason => {
        const ban = asyncMethodOf(fieldAt(guild, "members"), "ban");
        if (!ban) throw new Error("Serverul nu poate fi citit, deci banul nu poate fi aplicat.");
        return ban(userId, { reason: banReason });
      },
      reportFailedAutoBan: error => deps.logger("ERROR", "MODERATION", "Auto-ban-ul dupa warn a esuat; avertismentul ramane valid pentru reconciliere", { guildId, userId, error: errorDetail(error) })
    });
    return { ...result, autoBan };
  }

  return async function warnAutomatically(guildId: string, userId: string, username: string, reason: string): Promise<AutomaticWarning | null> {
    const warningId = randomUUID();
    const warnedAt = dateNow();
    const intent = sanctionIntentOf({ guildId, userId, username, moderatorId: requiredId(deps.botUserId(), "client.user") }, { sanction: "warn", reason, appliedAt: warnedAt, warningId });
    return recorded("sanction", intent, () => saveAndAnnounce(guildId, userId, username, reason, warningId, warnedAt));
  };
}
