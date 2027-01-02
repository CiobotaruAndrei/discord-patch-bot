"use strict";

import type { ModerationBotPermission, ModerationOutcome } from "./moderationSanctionUseCase.js";
import type { MemberNotice } from "./sanctionNotice.js";
import { type DeferredText, msg, tr, translated } from "../../shared/language/botLanguage.js";
import { refusal, success, warning , type CommandReply } from "../../shared/commandReply.js";
import { discordTime } from "../../shared/discordMoment.js";

const PERMISSION_LABELS: Record<ModerationBotPermission, string> = {
  ModerateMembers: "Moderate Members",
  KickMembers: "Kick Members",
  BanMembers: "Ban Members"
};

const SANCTION_LABELS: Record<"timeout" | "mute", string> = { timeout: "timeout", mute: "mute" };

const LIFT_COMMANDS: Record<"timeout" | "mute", string> = { timeout: "timeout remove", mute: "mute remove" };

const UNAVAILABLE_ACTIONS: Record<"timeout" | "remove-timeout" | "kick" | "ban", DeferredText> = {
  timeout: msg("Discord nu permite timeout pentru acest utilizator."),
  "remove-timeout": msg("Discord nu permite eliminarea sanctiunii."),
  kick: msg("kick indisponibil."),
  ban: msg("ban indisponibil.")
};

const AUTO_BAN_SUFFIX: Record<"not-reached" | "applied" | "failed" | "skipped", string | DeferredText> = {
  "not-reached": "",
  applied: msg(" Utilizatorul a fost banat automat dupa atingerea limitei."),
  failed: msg(" Avertismentul a fost salvat, dar auto-ban-ul a esuat si necesita interventie administrativa."),
  skipped: msg(" Limita de auto-ban a fost atinsa, dar ban-ul nu a putut fi aplicat (lipseste permisiunea Ban Members sau ierarhia Discord nu permite).")
};

function memberNoticeSuffix({ told, canAppeal }: MemberNotice): string {
  const notice = told ? tr` Membrul a fost anuntat in privat.` : tr` Membrul nu a putut fi anuntat in privat.`;
  return canAppeal ? notice : notice + tr` Sanctiunea nu a putut fi inregistrata, deci membrul nu o poate contesta.`;
}

export function moderationOutcomeMessage(outcome: ModerationOutcome, subject: string): CommandReply {
  switch (outcome.kind) {
    case "invalid-reason":
      return refusal(outcome.message);
    case "invalid-limit":
      return refusal(tr`limita trebuie sa fie un numar intreg pozitiv.`);
    case "limit-changed":
      return success(tr`limita de warn-uri a fost schimbata: ${outcome.previous} -> ${outcome.limit}.`);
    case "user-required":
      return refusal(tr`trebuie sa selectezi un utilizator.`);
    case "unban-unavailable":
      return refusal(tr`botul nu poate debana utilizatori.`);
    case "unbanned":
      return success(tr`${subject} a fost debanat.`);
    case "not-banned":
      return tr`${subject} nu este banat pe acest server.`;
    case "target-unavailable":
      return refusal(tr`utilizatorul nu poate fi sanctionat din cauza ierarhiei, a tipului de cont sau a absentei pe server.`);
    case "invalid-duration":
      return refusal(tr`durata trebuie sa fie intre 1s si ${outcome.maxDays}d (exemplu: 30m, 2h, 1d).`);
    case "bot-missing-permission":
      return refusal(tr`botul nu are permisiunea ${PERMISSION_LABELS[outcome.permission]}.`);
    case "discord-action-unavailable":
      return refusal(translated(UNAVAILABLE_ACTIONS[outcome.action]));
    case "sanctioned":
      return success(tr`${subject} a primit ${SANCTION_LABELS[outcome.command]} pana ${discordTime(outcome.expiresAt, "F")}.`) + memberNoticeSuffix(outcome.memberNotice);
    case "conflicting-sanctions":
      return refusal(tr`persistenta contine simultan timeout si mute pentru acest utilizator. Ruleaza reconcilierea inainte de eliminare.`);
    case "wrong-sanction-type":
      return refusal(tr`utilizatorul are ${SANCTION_LABELS[outcome.has]}, nu ${SANCTION_LABELS[outcome.asked]}. Foloseste \`/${LIFT_COMMANDS[outcome.has]}\`.`);
    case "no-active-sanction":
      return tr`Nu exista un ${SANCTION_LABELS[outcome.asked]} activ pentru ${subject}.`;
    case "sanction-removed":
      return success(tr`sanctiunea a fost eliminata pentru ${subject}.`);
    case "sanction-remove-partial":
      if (outcome.restoreState === "restored") {
        return warning(tr`inregistrarea ${SANCTION_LABELS[outcome.asked]} nu a putut fi stearsa din persistenta; timeout-ul Discord a fost restaurat pentru ${subject}.`);
      }
      if (outcome.restoreState === "expired") {
        return warning(tr`timeout-ul Discord a fost ridicat (sau a expirat fara durata ramasa) pentru ${subject}, dar stergerea inregistrarii ${SANCTION_LABELS[outcome.asked]} din persistenta a esuat. Verifica manual /${LIFT_COMMANDS[outcome.asked]}.`);
      }
      return warning(tr`timeout-ul Discord a fost ridicat pentru ${subject}, dar stergerea din persistenta si restaurarea timeout-ului au esuat. Verifica manual /${LIFT_COMMANDS[outcome.asked]}.`);
    case "member-removed":
      return (outcome.expiresAt
        ? success(tr`${subject} a fost banat pana ${discordTime(outcome.expiresAt, "F")}; ban-ul se ridica singur.`)
        : success(tr`${subject} a fost ${outcome.command === "kick" ? tr`eliminat` : tr`banat`}.`)) + memberNoticeSuffix(outcome.memberNotice);
    case "warn-removed":
      return success(tr`${subject} are ${outcome.remaining} warn(uri) ramase.`);
    case "no-warnings":
      return tr`Utilizatorul nu are warn-uri active.`;
    case "warn-needs-evidence":
      return refusal(tr`warn-ul necesita motiv text sau un atasament direct.`);
    case "warn-channel-required":
      return refusal(tr`selecteaza optiunea \`canal\` pentru a configura canalul dedicat de warn.`);
    case "warn-channel-missing-permissions":
      return refusal(tr`canalul selectat nu poate primi warn-uri. Lipsesc: ${outcome.missing.join(", ")}.`);
    case "warn-channel-without-id":
      return refusal(tr`canalul selectat nu are un ID valid.`);
    case "warn-channel-unavailable":
      return refusal(tr`canalul de warn nu mai este disponibil.`);
    case "warn-orphaned":
      return warning(tr`warn-ul pentru ${subject} a fost salvat, dar mesajul pe canal nu a putut fi livrat si compensarea a esuat. Inregistrarea ramane si necesita interventie manuala (\`/warn remove\`).`);
    case "warned":
      return success(tr`${subject} a primit warn-ul #${outcome.count}.${AUTO_BAN_SUFFIX[outcome.autoBan]}`) + memberNoticeSuffix(outcome.memberNotice);
    case "unknown-command":
      return refusal(tr`comanda de moderare nu este recunoscuta.`);
  }
}
