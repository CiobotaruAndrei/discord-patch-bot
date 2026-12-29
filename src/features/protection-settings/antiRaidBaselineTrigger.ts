"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import type { ProtectionSubcommand } from "../command-catalog/securitySubcommands.js";
import type { ToggleProtectionOutcome } from "./toggleProtectionUseCase.js";

interface BaselineTriggerDeps {
  captureRaidBaseline?: (guildId: string) => Promise<boolean>;
  logger?: LoggerFunction;
  errorDetail: (error: unknown) => string;
}

export async function captureBaselineOnStart(
  outcome: ToggleProtectionOutcome,
  command: string,
  subcommand: ProtectionSubcommand,
  guildId: string,
  deps: BaselineTriggerDeps
): Promise<boolean> {
  if (outcome.kind !== "toggled" || command !== "start" || subcommand !== "anti-raid") return false;
  if (!deps.captureRaidBaseline) return false;

  const captured = await deps.captureRaidBaseline(guildId).catch((error: unknown) => {
    deps.logger?.("WARN", "SECURITY_COMMAND", "Baseline-ul anti-raid nu a putut fi capturat la pornire", deps.errorDetail(error));
    return false;
  });

  if (!captured) {
    deps.logger?.("WARN", "SECURITY_COMMAND", "Anti-raid a pornit fara baseline curat; recovery va porni de la starea de la confirmare", { guildId });
  }
  return captured;
}
