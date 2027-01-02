import { createFailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { randomUUID } from "node:crypto";
import { quoteUntrusted } from "../../shared/discordText.js";
import { errorDetail } from "../../shared/errors.js";
import { recordOf } from "../../shared/unknownValues.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { tr } from "../../shared/language/botLanguage.js";
import { APPEAL_BUTTONS } from "../command-routing/buttonIds.js";
import type { CaseSanction, ModerationCaseRepository } from "./moderationCaseRepository.js";
import { waitWithoutKeepingAlive } from "../../shared/wait.js";
import { discordTime } from "../../shared/discordMoment.js";

const CASE_RETRY_PAUSES_MS: readonly number[] = [1_000, 5_000, 30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];

export interface AnnouncedSanction {
  sanction: CaseSanction;
  reason: string | undefined;
  appliedAt: Date;
  expiresAt: Date | null;
  warningId?: string;
  warningCount?: number;
}

export interface MemberNotice {
  told: boolean;
  canAppeal: boolean;
}

type NoticePayload = {
  content: string;
  components: Array<Record<string, unknown>>;
  allowedMentions: { parse: [] };
};

interface SanctionNoticeDeps {
  cases: ModerationCaseRepository;
  guild: { id: string; name?: string | undefined };
  userId: string;
  sendPrivately: (payload: NoticePayload) => Promise<unknown>;
  currentBanReason: () => Promise<string | null>;
  logger: LoggerFunction;
  wait?: (milliseconds: number) => Promise<void>;
}

function headline(sanction: AnnouncedSanction, guildName: string): string {
  const until = sanction.expiresAt ? discordTime(sanction.expiresAt, "F") : "";
  switch (sanction.sanction) {
    case "timeout":
      return tr`Ai primit timeout pe serverul **${guildName}** pana ${until}. Pana atunci nu poti scrie si nu poti vorbi acolo.`;
    case "mute":
      return tr`Ai primit mute pe serverul **${guildName}** pana ${until}. Pana atunci nu poti scrie si nu poti vorbi acolo.`;
    case "kick":
      return tr`Ai fost eliminat de pe serverul **${guildName}**.`;
    case "warn":
      return tr`Ai primit un avertisment pe serverul **${guildName}** (${sanction.warningCount ?? 1} in total).`;
    case "ban":
      return until
        ? tr`Ai fost banat de pe serverul **${guildName}** pana ${until}. Dupa aceea poti reveni cu o invitatie noua.`
        : tr`Ai fost banat permanent de pe serverul **${guildName}**.`;
  }
}

export function sanctionNoticePayload(sanction: AnnouncedSanction, guildName: string, appealCaseId: string | null): NoticePayload {
  const lines = [
    headline(sanction, guildName),
    sanction.reason ? tr`Motiv:\n${quoteUntrusted(sanction.reason)}` : tr`Moderatorul nu a scris un motiv.`
  ];
  if (appealCaseId) lines.push(tr`Daca crezi ca este o greseala, scrie aici \`/contest\`, alege serverul si spune de ce, sau apasa butonul de mai jos. Contestatia ajunge doar la moderatorii acestui server si o poti trimite o singura data.`);
  return {
    content: lines.join("\n"),
    components: appealCaseId
      ? [{ type: 1, components: [{ type: 2, style: 1, label: tr`Contesta`, custom_id: APPEAL_BUTTONS.id("open", appealCaseId) }] }]
      : [],
    allowedMentions: { parse: [] }
  };
}

export function createSanctionNotice(deps: SanctionNoticeDeps) {
  const guildName = deps.guild.name ?? deps.guild.id;

  const failures = createFailureLog(deps.logger, "MODERATION_CASE");

  function warn(message: string, error: unknown): void {
    deps.logger("WARN", "MODERATION_CASE", message, errorDetail(error));
  }

  async function retryCaseWrite(message: string, write: () => Promise<void>): Promise<void> {
    const wait = deps.wait ?? waitWithoutKeepingAlive;
    for (const pauseMs of CASE_RETRY_PAUSES_MS) {
      await wait(pauseMs);
      const saved = await write().then(() => true, (error: unknown) => { warn(message, error); return false; });
      if (saved) return;
    }
  }

  async function settleCase(message: string, write: () => Promise<void>): Promise<void> {
    await write().catch((error: unknown) => {
      warn(message, error);
      retryCaseWrite(message, write).catch((failure: unknown) => warn(message, failure));
    });
  }

  async function openCase(sanction: AnnouncedSanction): Promise<string> {
    const caseId = randomUUID();
    await deps.cases.open({
      _id: caseId,
      guildId: deps.guild.id,
      guildName,
      userId: deps.userId,
      sanction: sanction.sanction,
      reason: sanction.reason ?? "",
      appliedAt: sanction.appliedAt,
      expiresAt: sanction.expiresAt,
      warningId: sanction.warningId ?? null
    });
    return caseId;
  }

  async function openOptionalCase(sanction: AnnouncedSanction): Promise<string | null> {
    return openCase(sanction).catch((error: unknown) => {
      warn("Sanctiunea nu a putut fi inregistrata; membrul este anuntat fara buton de contestatie", error);
      return null;
    });
  }

  async function announce(sanction: AnnouncedSanction, caseId: string | null): Promise<{ delivered: boolean; withdraw: () => Promise<void> }> {
    try {
      const message = await deps.sendPrivately(sanctionNoticePayload(sanction, guildName, caseId));
      return {
        delivered: true,
        withdraw: async () => { await asyncMethodOf(recordOf(message), "delete")?.(); }
      };
    } catch (error: unknown) {
      failures.note("sendPrivately", error);
      return { delivered: false, withdraw: async () => undefined };
    }
  }

  async function removeAnnounced(sanction: AnnouncedSanction, act: () => Promise<unknown>): Promise<MemberNotice> {
    const caseId = sanction.sanction === "ban" ? await openCase(sanction) : await openOptionalCase(sanction);
    const notice = await announce(sanction, caseId);
    try {
      await act();
    } catch (error: unknown) {
      await notice.withdraw().catch((failure: unknown) => warn("Mesajul despre o sanctiune neaplicata nu a putut fi retras", failure));
      if (caseId) await settleCase("Inregistrarea unei sanctiuni neaplicate nu a putut fi stearsa", () => deps.cases.discard(caseId));
      throw error;
    }
    if (caseId && sanction.sanction === "ban") {
      await deps.currentBanReason()
        .then(async reason => { if (reason !== null) await settleCase("Motivul ban-ului nu a putut fi retinut", () => deps.cases.rememberBanReason(caseId, reason)); })
        .catch((failure: unknown) => warn("Motivul ban-ului nu a putut fi retinut", failure));
    }
    return { told: notice.delivered, canAppeal: caseId !== null };
  }

  async function announceApplied(sanction: AnnouncedSanction): Promise<MemberNotice> {
    const caseId = await openOptionalCase(sanction);
    return { told: (await announce(sanction, caseId)).delivered, canAppeal: caseId !== null };
  }

  return { removeAnnounced, announceApplied };
}
