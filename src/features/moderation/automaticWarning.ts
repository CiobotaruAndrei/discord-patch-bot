import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { randomUUID } from "node:crypto";
import { applyWarnLimitBan, type WarnLimitBanOutcome } from "./warnLimitBan.js";
import { errorDetail } from "../../shared/errors.js";
import { fieldAt, identifierAt } from "../../shared/discordGuildReading.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { textOf } from "../../shared/unknownValues.js";
import { createModerationCaseRepository, type ModerationCaseModelLike } from "./moderationCaseRepository.js";
import type { ModerationGuildModel } from "./moderationModel.js";
import { createSanctionNotice } from "./sanctionNotice.js";
import { addWarning } from "./warningRepository.js";

interface AutomaticWarningDeps {
  GuildModel: ModerationGuildModel;
  ModerationCaseModel: ModerationCaseModelLike;
  readGuild(guildId: string): unknown;
  readUsers(): unknown;
  botUserId(): string;
  logger?: LoggerFunction;
}

export interface AutomaticWarning {
  count: number;
  limit: number;
  autoBan: WarnLimitBanOutcome;
}

export function createAutomaticWarning(deps: AutomaticWarningDeps) {
  const cases = createModerationCaseRepository(deps.ModerationCaseModel);

  function noticeFor(guild: unknown, guildId: string, userId: string) {
    return createSanctionNotice({
      cases,
      guild: { id: guildId, name: identifierAt(guild, "name") ?? undefined },
      userId,
      sendPrivately: async payload => {
        const send = asyncMethodOf(deps.readUsers(), "send");
        if (!send) throw new Error("Utilizatorul nu poate primi mesaje private.");
        return send(userId, payload);
      },
      currentBanReason: async () => {
        const fetchBan = asyncMethodOf(fieldAt(guild, "bans"), "fetch");
        return fetchBan ? textOf(fieldAt(await fetchBan({ user: userId, force: true }), "reason")) : null;
      },
      logger: deps.logger
    });
  }

  return async function warnAutomatically(guildId: string, userId: string, username: string, reason: string): Promise<AutomaticWarning | null> {
    const warningId = randomUUID();
    const warnedAt = dateNow();
    const result = await addWarning(deps.GuildModel, guildId, { warningId, userId, username, moderatorId: deps.botUserId(), warnedAt })
      .catch((error: unknown) => {
        deps.logger?.("ERROR", "MODERATION", "Avertismentul automat nu a putut fi salvat", errorDetail(error));
        return null;
      });
    if (!result) return null;
    const guild = deps.readGuild(guildId);
    const notice = noticeFor(guild, guildId, userId);
    const autoBan = await applyWarnLimitBan(
      fieldAt(guild, "members"), userId, result.limit, result.count,
      (banReason, ban) => notice.removeAnnounced({ sanction: "ban", reason: banReason, appliedAt: warnedAt, expiresAt: null }, ban)
    );
    if (autoBan !== "applied") {
      await notice.announceApplied({ sanction: "warn", reason, appliedAt: warnedAt, expiresAt: null, warningId, warningCount: result.count });
    }
    return { ...result, autoBan };
  };
}
