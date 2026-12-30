"use strict";

import { createFailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { ProtectionSubcommand } from "../command-catalog/securitySubcommands.js";
import type { ToggleProtectionOutcome } from "./toggleProtectionUseCase.js";
import { msg, translated } from "../../shared/language/botLanguage.js";
import { warning } from "../../shared/commandReply.js";

interface WebhookBaselineTriggerDeps {
  logger?: LoggerFunction;
  captureWebhookBaseline?: (guildId: string) => Promise<boolean>;
}

const CAPTURED = msg("Baseline-ul webhook a fost capturat pentru canalele serverului.");
const NOT_CAPTURED = [
  msg("baseline-ul webhook nu a putut fi capturat. Verifica Manage Webhooks si ca nu exista un raid confirmat, apoi ruleaza din nou comanda; "),
  msg("pana atunci prima modificare dintr-un canal fara baseline nu poate fi evaluata.")
];

export async function webhookBaselineNoteOnStart(
  outcome: ToggleProtectionOutcome,
  command: string,
  subcommand: ProtectionSubcommand,
  guildId: string,
  deps: WebhookBaselineTriggerDeps
): Promise<string | null> {
  if (outcome.kind !== "toggled" || command !== "start" || subcommand !== "moderation-guard") return null;
  if (!deps.captureWebhookBaseline) return null;
  return await deps.captureWebhookBaseline(guildId).catch(createFailureLog(deps.logger, "WEBHOOK_GUARD").instead("captureWebhookBaseline", false, guildId)) ? translated(CAPTURED) : warning(NOT_CAPTURED.join(""));
}
