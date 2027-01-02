"use strict";

import type { ChannelLockOutcome } from "../../channel-lock/channelLockUseCase.js";
import type { PurgeOutcome } from "../../moderation/purgeMessagesUseCase.js";
import type { ToggleProtectionOutcome } from "../toggleProtectionUseCase.js";
import { channelSettingOf } from "../securityCommandFields.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { PERMISSION_STATE_LABELS } from "./permissionStateLabels.js";
import { refusal, success, warning , type CommandReply } from "../../../shared/commandReply.js";
import { commandFailure } from "../../command-routing/commandFailure.js";

export function renderToggleProtectionOutcome(outcome: ToggleProtectionOutcome): CommandReply | null {
  if (outcome.kind === "unknown-subcommand") return null;
  if (outcome.kind === "channel-not-set") return refusal(tr`alege mai intai canalul cu \`/set ${channelSettingOf(outcome.subcommand)}\`.`);
  if (outcome.kind === "channel-missing-permissions") {
    return refusal(tr`canalul configurat nu mai are permisiunile View Channel, Send Messages si Embed Links.`);
  }
  if (outcome.kind === "not-ready") {
    return refusal(tr`protectia nu poate porni - lipsesc: ${outcome.missing.join(", ")}. Acorda-le botului si reincearca.`);
  }
  if (outcome.kind === "owner-only") {
    return refusal(tr`doar proprietarul serverului poate opri **${outcome.subcommand}**.`);
  }
  if (outcome.kind === "confirmation-required") {
    return refusal(tr`oprirea protectiei **${outcome.subcommand}** cere \`confirm:true\`. Serverul ramane neprotejat dupa oprire, iar un incident in curs nu se mai finalizeaza automat.`);
  }
  if (outcome.kind === "stop-refused") {
    return refusal(outcome.reason);
  }
  if (outcome.kind === "atomic-stop-failed") {
    return commandFailure(outcome.error, tr`protectia **${outcome.subcommand}** NU a fost oprita, deoarece anularea atomica a aprobarilor active a esuat. Starea anterioara a ramas activa.`);
  }
  if (outcome.kind === "stopped-with-cancellations") {
    const base = success(tr`protectia **${outcome.subcommand}** a fost oprita. Solicitari/aprobari active anulate: ${outcome.cancelled}.`);
    return outcome.note ? `${base} ${outcome.note}` : base;
  }
  if (outcome.kind === "started-with-backfill") {
    const unconfirmedNote = outcome.result.sentUnconfirmed > 0
      ? tr` ${outcome.result.sentUnconfirmed} au fost trimise si marcate neconfirmate in baza de date (starea protectoare e persistata, deci nu se retrimit).`
      : "";
    const undeterminedNote = outcome.result.undetermined > 0
      ? tr` ${outcome.result.undetermined} au fost trimise, dar starea NU a putut fi persistata deloc (nedeterminata): claim-ul ramane blocat, nu se retrimit, si sunt reconciliate automat la urmatoarea pornire.`
      : "";
    return success(tr`protectia **${outcome.subcommand}** a fost pornita. Au fost verificate conturile existente si trimise ${outcome.result.delivered} alerte confirmate.${unconfirmedNote}${undeterminedNote}`);
  }
  const status = outcome.command === "start"
    ? success(tr`protectia **${outcome.subcommand}** a fost pornita.`)
    : success(tr`protectia **${outcome.subcommand}** a fost oprita.`);
  return outcome.degraded ? `${status}\n${outcome.degraded}` : status;
}

function openAccessNote(openRoleIds: readonly string[], openThreads: boolean): string {
  const roles = openRoleIds.length > 0
    ? tr` Atentie: ${openRoleIds.map(id => `<@&${id}>`).join(", ")} au dreptul explicit de a scrie aici si pot scrie in continuare.`
    : "";
  return `${roles}${openThreads ? tr` Thread-urile deschise ale canalului nu sunt blocate.` : ""}`;
}

export function renderChannelLockOutcome(
  outcome: ChannelLockOutcome,
  context: { channelId: string; openRoleIds?: readonly string[]; openThreads?: boolean }
): CommandReply {
  if (outcome.kind === "channel-not-editable") return refusal(tr`canalul selectat nu permite modificarea permisiunilor.`);
  if (outcome.kind === "permissions-unreadable") {
    return refusal(tr`permisiunile efective ale botului nu pot fi verificate pentru canalul selectat.`);
  }
  if (outcome.kind === "missing-permissions") {
    return refusal(tr`botul nu are permisiunile efective necesare in acel canal pentru blocare/deblocare: ${outcome.missing.join(", ")}. Acorda-le si reincearca.`);
  }
  if (outcome.kind === "channel-cannot-receive-notice") {
    return refusal(tr`canalul selectat nu poate primi mesajul obligatoriu de blocare.`);
  }
  if (outcome.kind === "not-locked") return refusal(tr`canalul nu este blocat de bot.`);
  if (outcome.kind === "raid-lockdown-active") {
    return refusal(tr`canalul este blocat acum de anti-raid (incident \`${outcome.incidentId}\`). `
      + (outcome.lockedManually
        ? tr`Dupa incheierea incidentului ramane blocat din \`/lock-channel\`; ruleaza atunci din nou \`/unlock-channel\`.`
        : tr`Se deblocheaza automat dupa restaurare; proprietarul o poate porni cu \`/anti-raid force-stop\`.`));
  }
  if (outcome.kind === "already-locked") return refusal(tr`canalul este deja blocat de bot.`);
  if (outcome.kind === "invalid-reason") return refusal(outcome.message);
  if (outcome.kind === "reason-required") return refusal(tr`blocarea necesita motiv text sau un atasament direct.`);
  if (outcome.kind === "previous-state-unknown") return refusal(tr`starea anterioara a permisiunii nu este disponibila.`);
  if (outcome.kind === "notice-failed") {
    return commandFailure(outcome.error, tr`mesajul de blocare nu a putut fi trimis, deci canalul nu a fost blocat.`);
  }
  if (outcome.kind === "failed") return commandFailure(outcome.error, tr`Eroare la modificarea permisiunilor canalului.`);
  if (outcome.kind === "applied") {
    return outcome.command === "lock-channel"
      ? success(tr`canalul a fost blocat${outcome.reason ? tr` (motiv: ${outcome.reason})` : ""}.${openAccessNote(context.openRoleIds ?? [], context.openThreads === true)}`)
      : success(tr`canalul a fost deblocat.`);
  }
  return renderDivergedLock(outcome, context.channelId);
}

function renderDivergedLock(outcome: Extract<ChannelLockOutcome, { kind: "diverged" }>, channelId: string): string {
  const recoveryNote = outcome.recoveryScheduled
    ? tr` Divergenta a fost inregistrata pentru recovery automat: un worker idempotent reincearca restaurarea si o inchide doar dupa ce Discord si baza de date converg (nu suprascrie o schimbare legitima facuta intre timp).`
    : tr` Divergenta NU a putut fi inregistrata pentru recovery automat, deci necesita interventie manuala.`;
  const locking = outcome.command === "lock-channel";
  const discordStateLabel = locking ? tr`blocat (SendMessages=deny)` : tr`deblocat`;
  return warning(tr`${locking ? tr`blocarea` : tr`deblocarea`} canalului <#${channelId}> a modificat permisiunea in Discord, dar persistenta a esuat, iar revenirea permisiunii a esuat si dupa reincercare. Stare divergenta: Discord = ${discordStateLabel}, persistenta = NESALVATA. Restaureaza manual SendMessages la **${PERMISSION_STATE_LABELS[outcome.previous]}** pentru acel canal.${recoveryNote}`);
}

export function renderPurgeOutcome(outcome: PurgeOutcome): CommandReply {
  if (outcome.kind === "invalid-amount") {
    return refusal(tr`numarul de mesaje trebuie sa fie intre ${outcome.min} si ${outcome.max}.`);
  }
  if (outcome.kind === "channel-not-purgeable") return refusal(tr`canalul curent nu permite stergerea mesajelor.`);
  if (outcome.kind === "missing-permissions") {
    return refusal(tr`botul nu are permisiunile efective necesare in acest canal pentru stergerea in masa: ${outcome.missing.join(", ")}. Acorda-le si reincearca.`);
  }
  if (outcome.kind === "purge-failed") return commandFailure(outcome.error, tr`Eroare la stergerea mesajelor.`);
  return success(tr`au fost sterse ${outcome.deleted} mesaje. Discord nu permite stergerea in masa a mesajelor mai vechi de 14 zile; ${outcome.skipped} mesaje au fost omise sau nu mai existau.`);
}
