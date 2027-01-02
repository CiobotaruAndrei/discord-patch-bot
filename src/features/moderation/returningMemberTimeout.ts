import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import type { GuildSliceModel } from "../../shared/guildDomainSliceStore.js";
import { createFailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { errorDetail } from "../../shared/errors.js";
import { fieldAt, identifierAt } from "../../shared/discordGuildReading.js";
import { tr, type TextPerLanguage } from "../../shared/language/botLanguage.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { numberOrNull } from "../../shared/unknownValues.js";
import { createModerationCaseRepository, type ModerationCaseModelLike } from "./moderationCaseRepository.js";
import { findModerationRecordsForUser } from "./moderationStateReader.js";
import { createModerationStore } from "./moderationStore.js";

const SAME_TIMEOUT_TOLERANCE_MS = 60_000;

interface ReturningMemberTimeoutDeps {
  ModerationCaseModel: ModerationCaseModelLike;
  GuildModel: GuildSliceModel;
  GuildModerationModel: GuildSliceModel;
  logger: LoggerFunction;
  adminAlert: (kind: AdminAlertKind, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string) => Promise<unknown>;
  now?: () => number;
}

export interface ReturningMemberTimeoutRuntime {
  handleGuildMemberAdd: (member: unknown) => Promise<void>;
}

export function createReturningMemberTimeoutRuntime(deps: ReturningMemberTimeoutDeps): ReturningMemberTimeoutRuntime {
  const failures = createFailureLog(deps.logger, "MODERATION_APPEAL");
  const cases = createModerationCaseRepository(deps.ModerationCaseModel);
  const sanctions = createModerationStore(deps.GuildModel, deps.GuildModerationModel);
  const now = deps.now ?? timeNow;

  async function handleGuildMemberAdd(member: unknown): Promise<void> {
    const guildId = identifierAt(fieldAt(member, "guild"), "id");
    const userId = identifierAt(fieldAt(member, "user"), "id");
    const until = numberOrNull(fieldAt(member, "communicationDisabledUntilTimestamp"));
    if (!guildId || !userId || until === null || until <= now()) return;
    try {
      const accepted = await cases.acceptedTimeoutsOf(guildId, userId, new Date(now()));
      if (!accepted.some(record => Math.abs((record.expiresAt?.getTime() ?? 0) - until) <= SAME_TIMEOUT_TOLERANCE_MS)) return;
      const active = await findModerationRecordsForUser(sanctions, guildId, userId);
      if (active.timeout || active.mute) return;
      const timeout = asyncMethodOf(member, "timeout");
      if (!timeout) throw new Error("Botul nu poate ridica timeout-ul acestui membru.");
      await timeout(null, tr`Contestatie acceptata`);
    } catch (error: unknown) {
      deps.logger("WARN", "MODERATION_APPEAL", "Timeout-ul unui membru revenit, cu contestatia acceptata, nu a putut fi ridicat", { guildId, userId, error: errorDetail(error) });
      await deps.adminAlert(
        "moderation:appealed-timeout",
        () => tr`Un timeout contestat nu a putut fi ridicat`,
        () => tr`<@${userId}> a revenit pe server cu timeout-ul inca activ, desi contestatia i-a fost acceptata. Verifica permisiunea Moderate Members a botului sau ruleaza \`/timeout remove\`.`,
        guildId,
        userId
      ).catch(failures.instead("adminAlert", null, guildId));
    }
  }

  return { handleGuildMemberAdd };
}
