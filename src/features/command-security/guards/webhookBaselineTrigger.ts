"use strict";

import type { ToggleProtectionOutcome } from "../toggleProtectionUseCase.js";

export interface WebhookBaselineTriggerDeps {
  captureWebhookBaseline?: (guildId: string) => Promise<boolean>;
}

const CAPTURED = "Baseline-ul webhook a fost capturat pentru canalele serverului.";
const NOT_CAPTURED = "Atentie: baseline-ul webhook nu a putut fi capturat. Verifica Manage Webhooks si ca nu exista un raid confirmat, apoi ruleaza din nou comanda; "
  + "pana atunci prima modificare dintr-un canal fara baseline nu poate fi evaluata.";

export async function webhookBaselineNoteOnStart(
  outcome: ToggleProtectionOutcome,
  command: string,
  subcommand: string,
  guildId: string,
  deps: WebhookBaselineTriggerDeps
): Promise<string | null> {
  if (outcome.kind !== "toggled" || command !== "start" || subcommand !== "moderation-guard") return null;
  if (!deps.captureWebhookBaseline) return null;
  return await deps.captureWebhookBaseline(guildId).catch(() => false) ? CAPTURED : NOT_CAPTURED;
}
