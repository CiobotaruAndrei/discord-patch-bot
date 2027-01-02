import type { LoggerFunction } from "../../shared/logging.js";
import { createFailureLog } from "../../shared/failureLog.js";
import { fieldAt, identifierAt } from "../../shared/discordGuildReading.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { isRecord, textOf, textOrNull } from "../../shared/unknownValues.js";
import type { AppealLift, createAcceptedAppealLift } from "./acceptedAppealLift.js";
import type { ModerationCase, ModerationCaseRepository } from "./moderationCaseRepository.js";
import type { ModerationGuild } from "./moderationInteractionAdapters.js";

export interface AppealLiftIntent {
  guildId: string;
  caseId: string;
  moderatorId: string;
}

interface UnfinishedAppealLiftDeps {
  cases: ModerationCaseRepository;
  liftAppealed: ReturnType<typeof createAcceptedAppealLift>;
  readGuild: (guildId: string) => unknown;
  sendPrivately: (userId: string, payload: { content: string; allowedMentions: { parse: [] } }) => Promise<unknown>;
  noticeFor: (record: ModerationCase, lift: AppealLift, guildName: string) => string;
  logger: LoggerFunction;
}

export function decodeAppealLiftIntent(value: unknown): AppealLiftIntent | null {
  if (!isRecord(value)) return null;
  const guildId = textOf(value.guildId);
  const caseId = textOf(value.caseId);
  return guildId && caseId ? { guildId, caseId, moderatorId: textOf(value.moderatorId) } : null;
}

function requiredMethod(target: unknown, name: string): (...args: readonly unknown[]) => Promise<unknown> {
  const method = asyncMethodOf(target, name);
  if (!method) throw new Error("Serverul nu poate fi citit acum.");
  return method;
}

function moderationGuild(guild: unknown, guildId: string): ModerationGuild {
  const bans = fieldAt(guild, "bans");
  const fetchBan = requiredMethod(bans, "fetch");
  const fetchMember = requiredMethod(fieldAt(guild, "members"), "fetch");
  return {
    id: guildId,
    name: identifierAt(guild, "name") ?? guildId,
    bans: {
      fetch: async options => ({ reason: textOrNull(fieldAt(await fetchBan(options), "reason")) }),
      remove: requiredMethod(bans, "remove")
    },
    members: {
      fetch: async userId => {
        const member = await fetchMember({ user: userId, force: true });
        return { id: userId, timeout: requiredMethod(member, "timeout") };
      }
    }
  };
}

export function createUnfinishedAppealLiftSettlement(deps: UnfinishedAppealLiftDeps) {
  const failures = createFailureLog(deps.logger, "MODERATION_APPEAL");
  return async function settleAppealLift({ guildId, caseId, moderatorId }: AppealLiftIntent): Promise<void> {
    const record = await deps.cases.read(caseId);
    if (record?.appealStatus !== "accepted" || record.sanction === "kick") return;
    const guild = moderationGuild(deps.readGuild(guildId), guildId);
    const lift = await deps.liftAppealed(guild, record, moderatorId);
    if (lift === "inactive") return;
    deps.logger("INFO", "MODERATION_APPEAL", "Ridicarea unei sanctiuni contestate, intrerupta, a fost terminata", { guildId, userId: record.userId, sanction: record.sanction });
    await deps.sendPrivately(record.userId, { content: deps.noticeFor(record, lift, guild.name ?? guild.id), allowedMentions: { parse: [] } })
      .catch(failures.instead("users.send", undefined, guildId));
  };
}
