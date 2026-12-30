import { APPEAL_BUTTONS } from "../../command-routing/buttonIds.js";
import { quoteUntrusted } from "../../../shared/discordText.js";
import type { AppealDecision, CaseSanction, ModerationCase } from "../moderationCaseRepository.js";
import type { AppealLift } from "../acceptedAppealLift.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { discordTime } from "../../../shared/discordMoment.js";

const SANCTION_NAMES: Record<CaseSanction, string> = { timeout: "timeout", mute: "mute", kick: "kick", ban: "ban", warn: "warn" };

export function appealMessage(record: ModerationCase, appealText: string): string {
  const lines = [
    tr`Contestatie de la <@${record.userId}> (\`${record.userId}\`) pentru **${SANCTION_NAMES[record.sanction]}** din ${discordTime(record.appliedAt, "F")}.`
  ];
  if (record.reason) lines.push(tr`Motivul sanctiunii:`, quoteUntrusted(record.reason));
  lines.push(tr`Ce spune membrul:`, quoteUntrusted(appealText));
  return lines.join("\n");
}

export function appealButtons(caseId: string): Array<Record<string, unknown>> {
  return [{
    type: 1,
    components: [
      { type: 2, style: 3, label: tr`Accepta`, custom_id: APPEAL_BUTTONS.id("accept", caseId) },
      { type: 2, style: 4, label: tr`Respinge`, custom_id: APPEAL_BUTTONS.id("reject", caseId) }
    ]
  }];
}

function liftText(record: ModerationCase, lift: AppealLift): string {
  if (lift === "inactive") return tr`Sanctiunea nu mai era activa, deci nu a fost nimic de ridicat.`;
  if (lift === "on-return") return tr`Membrul nu este pe server acum. Botul ii ridica timeout-ul cand revine.`;
  if (record.sanction === "kick") return tr`Membrul poate reveni cu o invitatie noua.`;
  return record.sanction === "warn" ? tr`Avertismentul a fost sters.` : tr`Sanctiunea a fost ridicata.`;
}

export function appealSummary(record: ModerationCase): string {
  const decided = record.appealStatus === "accepted" ? tr`**Acceptata** de <@${record.appealDecidedBy ?? ""}>.`
    : record.appealStatus === "rejected" ? tr`**Respinsa** de <@${record.appealDecidedBy ?? ""}>.`
      : tr`**In asteptare.**`;
  return `${appealMessage(record, record.appealText)}\n${decided}`;
}

export function appealDecisionMessage(record: ModerationCase, decision: AppealDecision, moderatorId: string, lift: AppealLift | null, notified: boolean): string {
  return [
    appealMessage(record, record.appealText),
    decision === "accepted" ? tr`**Acceptata** de <@${moderatorId}>.` : tr`**Respinsa** de <@${moderatorId}>.`,
    ...(lift ? [liftText(record, lift)] : []),
    notified ? tr`Membrul a fost anuntat in privat.` : tr`Membrul nu a putut fi anuntat in privat.`
  ].join("\n");
}

export function appealDecisionNotice(record: ModerationCase, decision: AppealDecision, lift: AppealLift | null, guildName: string): string {
  if (decision === "rejected") return tr`Contestatia ta de pe serverul **${guildName}** a fost respinsa. Sanctiunea ramane.`;
  if (lift === "inactive") return tr`Contestatia ta de pe serverul **${guildName}** a fost acceptata. Sanctiunea contestata nu mai era activa; daca ai primit alta dupa ea, aceea ramane.`;
  if (lift === "on-return") return tr`Contestatia ta de pe serverul **${guildName}** a fost acceptata. Timeout-ul se ridica automat cand revii pe server.`;
  if (record.sanction === "kick" || record.sanction === "ban") {
    return tr`Contestatia ta de pe serverul **${guildName}** a fost acceptata. Poti reveni cu o invitatie noua.`;
  }
  return tr`Contestatia ta de pe serverul **${guildName}** a fost acceptata. Sanctiunea a fost ridicata.`;
}
