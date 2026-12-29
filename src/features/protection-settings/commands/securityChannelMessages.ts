import type { SetSecurityChannelOutcome } from "../setSecurityChannelUseCase.js";
import type { SecurityChannelField } from "../protectionSettingsRepository.js";
import { msg, tr, translated, type DeferredText } from "../../../shared/language/botLanguage.js";
import { refusal, success , type CommandReply } from "../../../shared/commandReply.js";
import { commandFailure } from "../../command-routing/commandFailure.js";

const CHANNEL_CONTENT: Readonly<Record<SecurityChannelField, DeferredText>> = {
  newAccountAlertChannelId: msg("alertele despre conturi noi"),
  threatAlertChannelId: msg("alertele despre linkuri si fisiere periculoase"),
  permissionRequestChannelId: msg("cererile de aprobare si alertele moderation-guard"),
  antiRaidAlertChannelId: msg("alertele anti-raid"),
  adAlertChannelId: msg("cererile si alertele despre reclame"),
  warningChannelId: msg("avertismentele date cu `/warn add`")
};

export function renderSetChannelOutcome(outcome: SetSecurityChannelOutcome): CommandReply | null {
  if (outcome.kind === "invalid-channel") return refusal(tr`trebuie selectat un canal valid.`);
  if (outcome.kind === "missing-permissions") {
    return refusal(tr`botul are nevoie de ${outcome.missing.join(", ")} in canalul selectat.`);
  }
  if (outcome.kind === "save-failed") return commandFailure(outcome.error, tr`Eroare la salvarea setarii.`);
  return success(tr`${translated(CHANNEL_CONTENT[outcome.field])} vor veni in <#${outcome.channelId}>.`);
}
