"use strict";

import { setAntiRaidThresholds } from "../setAntiRaidThresholdsUseCase.js";
import { renderThresholdOutcome } from "./antiRaidThresholdMessages.js";

import type { AntiRaidThresholds } from "../antiRaidThresholds.js";
import type { SecurityInteraction } from "../../protection-settings/securityInteractionContracts.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import type { CommandReply } from "../../../shared/commandReply.js";

type ThresholdsInteraction = Pick<SecurityInteraction, "options">;

interface AntiRaidThresholdsCommandDeps {
  readStored: () => { ok: true; stored: Record<string, unknown> | null | undefined } | { ok: false; error: unknown };
  persist: (thresholds: AntiRaidThresholds) => Promise<void>;
}

const COUNT_OPTIONS = ["duplicate-message-count", "mention-count", "server-ad-count", "link-messages", "coordinated-actors", "structure-changes", "identical-messages", "invite-messages"] as const;
const DURATION_OPTIONS = ["identical-window", "mention-window", "invite-window", "link-window", "coordination-window", "structure-window", "quiet-period", "mute-duration", "timeout-duration", "max-lockdown", "coordinated-window", "safety-period"] as const;

export function readThresholdOptions(interaction: ThresholdsInteraction): Record<string, unknown> {
  const received = optionsOf(interaction, "set anti-raid-thresholds");
  const provided: Record<string, unknown> = {};
  for (const name of COUNT_OPTIONS) provided[name] = received.integerIfGiven(name);
  for (const name of DURATION_OPTIONS) provided[name] = received.textIfGiven(name);
  return Object.fromEntries(Object.entries(provided).filter(([, value]) => value !== null));
}

export async function runAntiRaidThresholdsCommand(
  interaction: ThresholdsInteraction,
  deps: AntiRaidThresholdsCommandDeps
): Promise<CommandReply> {
  const current = deps.readStored();
  if (!current.ok) return renderThresholdOutcome({ kind: "read-failed", error: current.error });

  const outcome = await setAntiRaidThresholds(readThresholdOptions(interaction), {
    readStored: () => current.stored,
    persist: deps.persist
  });
  return renderThresholdOutcome(outcome);
}
