import { timeNow } from "../../shared/clock.js";
import { fieldAt } from "../../shared/discordGuildReading.js";
import { isMemberMissingError } from "../../shared/errors.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { numberOrNull } from "../../shared/unknownValues.js";
import { banReasonInForce, createGuildSanctionNotice } from "./guildSanctionNotice.js";
import type { ModerationCase, ModerationCaseRepository } from "./moderationCaseRepository.js";
import type { ModerationGuildModel } from "./moderationModel.js";
import type { ModerationRecord } from "./moderationRecords.js";
import { findModerationRecordsForUser, getModerationState } from "./moderationStateReader.js";
import type { SanctionIntent, Silence } from "./sanctionIntent.js";
import { saveMute, saveTimeout } from "./sanctionRepository.js";

const LATEST_START_MS = 60_000;
const DISCORD_ROUNDING_MS = 1_000;

interface UnfinishedSanctionDeps {
  cases: ModerationCaseRepository;
  GuildModel: ModerationGuildModel;
  readGuild: (guildId: string) => unknown;
  readUsers: () => unknown;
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
    const inForce = (end: Date | null | undefined): boolean => {
      const startedLater = until - (end?.getTime() ?? 0);
      return until > timeNow() && startedLater >= -DISCORD_ROUNDING_MS && startedLater <= LATEST_START_MS;
    };
    const reason = intent.reason ?? undefined;
    const { timeout, mute } = await findModerationRecordsForUser(deps.GuildModel, guildId, userId);
    if ([timeout, mute].some(record => record !== null && record.appliedAt.getTime() > appliedAt.getTime())) return false;
    if (!inForce(expiresAt)) return previous !== null && inForce(previous.record.expiresAt) && saveSilence(guildId, previous.kind, previous.record);
    const saved = await saveSilence(guildId, kind, { userId, username, moderatorId, appliedAt, expiresAt, ...(reason === undefined ? {} : { reason }) });
    if ((await deps.cases.openedAt(guildId, userId, appliedAt)).length > 0) return saved;
    await noticeFor(guild, guildId, userId).announceApplied({ sanction: kind, reason, appliedAt, expiresAt });
    return true;
  }

  async function tookEffect(guild: unknown, record: ModerationCase, banReasonBefore: string | null): Promise<boolean> {
    if (record.sanction === "ban") {
      const reason = await banReasonInForce(guild, record.userId);
      if (reason === null) return false;
      if (record.banReason !== null) return true;
      if (reason === banReasonBefore) return false;
      await deps.cases.rememberBanReason(record._id, reason);
      return true;
    }
    if (record.sanction !== "kick") return true;
    const member = await memberOf(guild, record.userId);
    return member === null || (numberOrNull(fieldAt(member, "joinedTimestamp")) ?? 0) > record.appliedAt.getTime();
  }

  async function announceWarning(guild: unknown, { guildId, userId, appliedAt, warningId, reason }: SanctionIntent): Promise<boolean> {
    if (!warningId) return false;
    const warnings = (await getModerationState(deps.GuildModel, guildId)).moderationWarnings.filter(warning => warning.userId === userId);
    if (!warnings.some(warning => warning.warningId === warningId)) return false;
    await noticeFor(guild, guildId, userId).announceApplied({ sanction: "warn", reason: reason ?? undefined, appliedAt, expiresAt: null, warningId, warningCount: warnings.length });
    return true;
  }

  async function settleRecorded(guild: unknown, intent: SanctionIntent): Promise<boolean> {
    const { guildId, userId, appliedAt } = intent;
    let kept = 0;
    let changed = false;
    for (const record of await deps.cases.openedAt(guildId, userId, appliedAt)) {
      if (record.appealStatus !== "none" || await tookEffect(guild, record, intent.banReasonBefore)) kept += 1;
      else {
        await deps.cases.discard(record._id);
        changed = true;
      }
    }
    return kept === 0 && await announceWarning(guild, intent) || changed;
  }

  return async function settleSanction(intent: SanctionIntent): Promise<void> {
    const { guildId, userId, sanction } = intent;
    const guild = deps.readGuild(guildId);
    if (!guild) throw new Error("Serverul nu poate fi citit acum.");
    const changed = sanction === "timeout" || sanction === "mute" ? await settleSilence(guild, intent, sanction) : await settleRecorded(guild, intent);
    if (changed) deps.logger("INFO", "MODERATION_RECONCILIATION", "O sanctiune intrerupta a fost adusa la starea reala de pe Discord", { guildId, userId, sanction });
  };
}
