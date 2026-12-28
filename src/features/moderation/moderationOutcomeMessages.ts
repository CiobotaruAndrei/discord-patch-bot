"use strict";

import type { ModerationOutcome } from "./moderationSanctionUseCase.js";
import { type DeferredText, msg, tr, translated } from "../../shared/language/botLanguage.js";

const PERMISSION_LABELS: Record<string, string> = {
  ModerateMembers: "Moderate Members",
  KickMembers: "Kick Members",
  BanMembers: "Ban Members"
};

const SANCTION_LABELS: Record<"timeout" | "mute", string> = { timeout: "timeout", mute: "mute" };

const LIFT_COMMANDS: Record<"timeout" | "mute", string> = { timeout: "timeout remove", mute: "mute remove" };

const UNAVAILABLE_ACTIONS: Record<"timeout" | "remove-timeout" | "kick" | "ban", DeferredText> = {
  timeout: msg("Eroare: Discord nu permite timeout pentru acest utilizator."),
  "remove-timeout": msg("Eroare: Discord nu permite eliminarea sanctiunii."),
  kick: msg("Eroare: kick indisponibil."),
  ban: msg("Eroare: ban indisponibil.")
};

const AUTO_BAN_SUFFIX: Record<"not-reached" | "applied" | "failed" | "skipped", string | DeferredText> = {
  "not-reached": "",
  applied: msg(" Utilizatorul a fost banat automat dupa atingerea limitei."),
  failed: msg(" Avertismentul a fost salvat, dar auto-ban-ul a esuat si necesita interventie administrativa."),
  skipped: msg(" Limita de auto-ban a fost atinsa, dar ban-ul nu a putut fi aplicat (lipseste permisiunea Ban Members sau ierarhia Discord nu permite).")
};

function memberNoticeSuffix(notified: boolean): string {
  return notified
    ? tr` Membrul a fost anuntat in privat.`
    : tr` Membrul nu a putut fi anuntat in privat.`;
}

export function moderationOutcomeMessage(outcome: ModerationOutcome, subject: string): string {
  switch (outcome.kind) {
    case "invalid-reason":
      return outcome.message;
    case "invalid-limit":
      return tr`Eroare: limita trebuie sa fie un numar intreg pozitiv.`;
    case "limit-changed":
      return tr`OK: limita de warn-uri a fost schimbata: ${outcome.previous} -> ${outcome.limit}.`;
    case "user-required":
      return tr`Eroare: trebuie sa selectezi un utilizator.`;
    case "unban-unavailable":
      return tr`Eroare: botul nu poate debana utilizatori.`;
    case "unbanned":
      return tr`OK: ${subject} a fost debanat.`;
    case "not-banned":
      return tr`${subject} nu este banat pe acest server.`;
    case "target-unavailable":
      return tr`Eroare: utilizatorul nu poate fi sanctionat din cauza ierarhiei, a tipului de cont sau a absentei pe server.`;
    case "invalid-duration":
      return tr`Eroare: durata trebuie sa fie intre 1s si ${outcome.maxDays}d (exemplu: 30m, 2h, 1d).`;
    case "bot-missing-permission":
      return tr`Eroare: botul nu are permisiunea ${PERMISSION_LABELS[outcome.permission] ?? outcome.permission}.`;
    case "discord-action-unavailable":
      return translated(UNAVAILABLE_ACTIONS[outcome.action]);
    case "sanctioned":
      return tr`OK: ${subject} a primit ${SANCTION_LABELS[outcome.command]} pana <t:${Math.floor(outcome.expiresAt.getTime() / 1000)}:F>.` + memberNoticeSuffix(outcome.memberNotified);
    case "conflicting-sanctions":
      return tr`Eroare: persistenta contine simultan timeout si mute pentru acest utilizator. Ruleaza reconcilierea inainte de eliminare.`;
    case "wrong-sanction-type":
      return tr`Eroare: utilizatorul are ${SANCTION_LABELS[outcome.has]}, nu ${SANCTION_LABELS[outcome.asked]}. Foloseste \`/${LIFT_COMMANDS[outcome.has]}\`.`;
    case "no-active-sanction":
      return tr`Nu exista un ${SANCTION_LABELS[outcome.asked]} activ pentru ${subject}.`;
    case "sanction-removed":
      return tr`OK: sanctiunea a fost eliminata pentru ${subject}.`;
    case "sanction-remove-partial":
      if (outcome.restoreState === "restored") {
        return tr`Atentie: inregistrarea ${SANCTION_LABELS[outcome.asked]} nu a putut fi stearsa din persistenta; timeout-ul Discord a fost restaurat pentru ${subject}.`;
      }
      if (outcome.restoreState === "expired") {
        return tr`Atentie: timeout-ul Discord a fost ridicat (sau a expirat fara durata ramasa) pentru ${subject}, dar stergerea inregistrarii ${SANCTION_LABELS[outcome.asked]} din persistenta a esuat. Verifica manual /${LIFT_COMMANDS[outcome.asked]}.`;
      }
      return tr`Atentie: timeout-ul Discord a fost ridicat pentru ${subject}, dar stergerea din persistenta si restaurarea timeout-ului au esuat. Verifica manual /${LIFT_COMMANDS[outcome.asked]}.`;
    case "member-removed":
      return (outcome.expiresAt
        ? tr`OK: ${subject} a fost banat pana <t:${Math.floor(outcome.expiresAt.getTime() / 1000)}:F>; ban-ul se ridica singur.`
        : tr`OK: ${subject} a fost ${outcome.command === "kick" ? tr`eliminat` : tr`banat`}.`) + memberNoticeSuffix(outcome.memberNotified);
    case "warn-removed":
      return tr`OK: ${subject} are ${outcome.remaining} warn(uri) ramase.`;
    case "no-warnings":
      return tr`Utilizatorul nu are warn-uri active.`;
    case "warn-needs-evidence":
      return tr`Eroare: warn-ul necesita motiv text sau un atasament direct.`;
    case "warn-channel-required":
      return tr`Eroare: selecteaza optiunea \`canal\` pentru a configura canalul dedicat de warn.`;
    case "warn-channel-missing-permissions":
      return tr`Eroare: canalul selectat nu poate primi warn-uri. Lipsesc: ${outcome.missing.join(", ")}.`;
    case "warn-channel-without-id":
      return tr`Eroare: canalul selectat nu are un ID valid.`;
    case "warn-channel-unavailable":
      return tr`Eroare: canalul de warn nu mai este disponibil.`;
    case "warn-orphaned":
      return tr`Atentie: warn-ul pentru ${subject} a fost salvat, dar mesajul pe canal nu a putut fi livrat si compensarea a esuat. Inregistrarea ramane si necesita interventie manuala (\`/warn remove\`).`;
    case "warned":
      return tr`OK: ${subject} a primit warn-ul #${outcome.count}.${AUTO_BAN_SUFFIX[outcome.autoBan]}` + memberNoticeSuffix(outcome.memberNotified);
    case "unknown-command":
      return tr`Eroare: comanda de moderare nu este recunoscuta.`;
  }
}
