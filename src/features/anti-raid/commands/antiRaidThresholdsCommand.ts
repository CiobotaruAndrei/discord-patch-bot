"use strict";

import { setAntiRaidThresholds } from "../setAntiRaidThresholdsUseCase.js";
import { renderThresholdOutcome } from "./antiRaidThresholdMessages.js";

import type { AntiRaidThresholds } from "../antiRaidThresholds.js";
import type { SecurityOptions } from "../../protection-settings/securityInteractionContracts.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

interface AntiRaidThresholdsCommandDeps {
  readStored: () => { ok: true; stored: Record<string, unknown> | null | undefined } | { ok: false };
  persist: (thresholds: AntiRaidThresholds) => Promise<void>;
  onSaveFailure?: (error: unknown) => void;
  formatError: (error: unknown) => string;
}

const COUNT_OPTIONS = ["duplicate-message-count", "mention-count", "server-ad-count", "link-messages", "coordinated-actors", "structure-changes", "identical-messages", "invite-messages"] as const;
const DURATION_OPTIONS = ["identical-window", "mention-window", "invite-window", "link-window", "coordination-window", "structure-window", "quiet-period", "mute-duration", "timeout-duration", "max-lockdown", "coordinated-window", "safety-period"] as const;

export function readThresholdOptions(options: SecurityOptions): Record<string, unknown> {
  const received = optionsOf({ options }, "set anti-raid-thresholds");
  const provided: Record<string, unknown> = {};
  for (const name of COUNT_OPTIONS) provided[name] = received.integerIfGiven(name);
  for (const name of DURATION_OPTIONS) provided[name] = received.textIfGiven(name);
  return Object.fromEntries(Object.entries(provided).filter(([, value]) => value !== null));
}

export async function runAntiRaidThresholdsCommand(
  options: SecurityOptions,
  deps: AntiRaidThresholdsCommandDeps
): Promise<string> {
  const current = deps.readStored();
  if (!current.ok) return renderThresholdOutcome({ kind: "read-failed" }, deps.formatError);

  const outcome = await setAntiRaidThresholds(readThresholdOptions(options), {
    readStored: () => current.stored,
    persist: deps.persist
  });
  if (outcome.kind === "save-failed") deps.onSaveFailure?.(outcome.error);
  return renderThresholdOutcome(outcome, deps.formatError);
}
