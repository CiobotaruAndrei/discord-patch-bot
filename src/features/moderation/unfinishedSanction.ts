import { timeNow } from "../../shared/clock.js";
import { fieldAt } from "../../shared/discordGuildReading.js";
import { isBanMissingError, isMemberMissingError } from "../../shared/errors.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { numberOrNull } from "../../shared/unknownValues.js";
import { createGuildSanctionNotice, readBanReason } from "./guildSanctionNotice.js";
import type { ModerationCase, ModerationCaseRepository } from "./moderationCaseRepository.js";
import type { ModerationGuildModel } from "./moderationModel.js";
import type { ModerationRecord } from "./moderationRecords.js";
import { findModerationRecordsForUser } from "./moderationStateReader.js";
import type { SanctionIntent, Silence } from "./sanctionIntent.js";
import { saveMute, saveTimeout } from "./sanctionRepository.js";
import { removeWarningById } from "./warningRepository.js";

const SAME_END_TOLERANCE_MS = 60_000;

interface UnfinishedSanctionDeps {
  cases: ModerationCaseRepository;
  GuildModel: ModerationGuildModel;
  readGuild(guildId: string): unknown;
  readUsers(): unknown;
  logger: LoggerFunction;
}

export function createUnfinishedSanctionSettlement(deps: UnfinishedSanctionDeps) {
  const noticeFor = createGuildSanctionNotice(deps);

  async function memberOf(guild: unknown, userId: string): Promise<unknown> {
    const fetchMember = asyncMethodOf(fieldAt(guild, "members"), "fetch");
    if (!fetchMember) throw new Error("Membrii serverului nu pot fi cititi.");
    return fetchMember({ user: userId, force: true }).catch((error: unknown) => {
      if (isMemberMissingError(error)) return null;
      throw error;
    });
  }

  async function saveSilence(guildId: string, kind: Silence, record: ModerationRecord): Promise<boolean> {
    const saved = (await findModerationRecordsForUser(deps.GuildModel, guildId, record.userId))[kind];
    if (saved?.appliedAt.getTime() === record.appliedAt.getTime()) return false;
    await (kind === "timeout" ? saveTimeout : saveMute)(deps.GuildModel, guildId, record);
    return true;
  }

  async function settleSilence(guild: unknown, intent: SanctionIntent, kind: Silence): Promise<boolean> {
    const { guildId, userId, username, moderatorId, appliedAt, expiresAt, previous } = intent;
    const until = numberOrNull(fieldAt(await memberOf(guild, userId), "communicationDisabledUntilTimestamp")) ?? 0;
    const inForce = (end: Date | null | undefined): boolean => until > timeNow() && Math.abs((end?.getTime() ?? 0) - until) <= SAME_END_TOLERANCE_MS;
    const reason = intent.reason ?? undefined;
    if (!inForce(expiresAt)) return previous !== null && inForce(previous.record.expiresAt) && saveSilence(guildId, previous.kind, previous.record);
    const saved = await saveSilence(guildId, kind, { userId, username, moderatorId, appliedAt, expiresAt, ...(reason === undefined ? {} : { reason }) });
    if ((await deps.cases.openedAt(guildId, userId, appliedAt)).length > 0) return saved;
    await noticeFor(guild, guildId, userId).announceApplied({ sanction: kind, reason, appliedAt, expiresAt });
    return true;
  }

  async function tookEffect(guild: unknown, record: ModerationCase): Promise<boolean> {
    if (record.sanction === "ban") {
      try {
        const reason = await readBanReason(guild, record.userId);
        if (reason !== null && record.banReason === null) await deps.cases.rememberBanReason(record._id, reason);
        return true;
      } catch (error: unknown) {
        if (isBanMissingError(error)) return false;
        throw error;
      }
    }
    if (record.sanction !== "kick") return true;
    const member = await memberOf(guild, record.userId);
    return member === null || (numberOrNull(fieldAt(member, "joinedTimestamp")) ?? 0) > record.appliedAt.getTime();
  }

  async function settleRecorded(guild: unknown, { guildId, userId, appliedAt, warningId }: SanctionIntent): Promise<boolean> {
    let kept = 0;
    let changed = false;
    for (const record of await deps.cases.openedAt(guildId, userId, appliedAt)) {
      if (record.appealStatus !== "none" || await tookEffect(guild, record)) kept += 1;
      else {
        await deps.cases.discard(record._id);
        changed = true;
      }
    }
    if (kept > 0 || !warningId) return changed;
    return await removeWarningById(deps.GuildModel, guildId, warningId) || changed;
  }

  return async function settleSanction(intent: SanctionIntent): Promise<void> {
    const { guildId, userId, sanction } = intent;
    const guild = deps.readGuild(guildId);
    if (!guild) throw new Error("Serverul nu poate fi citit acum.");
    const changed = sanction === "timeout" || sanction === "mute" ? await settleSilence(guild, intent, sanction) : await settleRecorded(guild, intent);
    if (changed) deps.logger("INFO", "MODERATION_RECONCILIATION", "O sanctiune intrerupta a fost adusa la starea reala de pe Discord", { guildId, userId, sanction });
  };
}
