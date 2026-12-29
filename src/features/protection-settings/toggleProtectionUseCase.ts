"use strict";

import type { ProtectionSubcommand } from "../command-catalog/securitySubcommands.js";
import { errorMessage } from "../../shared/errors.js";

type ProtectionCommand = "start" | "stop";

export type ProtectionBackfillResult = {
  delivered: number;
  sentUnconfirmed: number;
  undetermined: number;
};

export type ToggleProtectionOutcome =
  | { kind: "unknown-subcommand" }
  | { kind: "channel-not-set"; subcommand: ProtectionSubcommand }
  | { kind: "channel-missing-permissions" }
  | { kind: "not-ready"; missing: readonly string[] }
  | { kind: "owner-only"; subcommand: ProtectionSubcommand }
  | { kind: "confirmation-required"; subcommand: ProtectionSubcommand }
  | { kind: "stop-refused"; subcommand: ProtectionSubcommand; reason: string }
  | { kind: "atomic-stop-failed"; subcommand: ProtectionSubcommand; error: unknown }
  | { kind: "stopped-with-cancellations"; subcommand: ProtectionSubcommand; cancelled: number; note: string | null }
  | { kind: "started-with-backfill"; subcommand: ProtectionSubcommand; result: ProtectionBackfillResult }
  | { kind: "toggled"; subcommand: ProtectionSubcommand; command: ProtectionCommand; degraded: string | null };

export type ToggleProtectionInput = {
  command: ProtectionCommand;
  subcommand: ProtectionSubcommand;
  hasToggleFields: boolean;
  needsReadinessCheck: boolean;
  ownerOnly?: boolean;
  isOwner?: boolean;
  confirmed?: boolean;
  needsAtomicStop: boolean;
  needsBackfill: boolean;
  needsActiveIncident?: boolean;
};

export type ToggleProtectionDeps = {
  readConfiguredChannel: () => string | null;
  readiness: { readinessGaps: () => readonly string[]; degradedReport: () => string | null };
  readChannelPermissions: (channelId: string) => Promise<{ viewChannel?: boolean; sendMessages?: boolean; embedLinks?: boolean } | null>;
  countActiveApprovals: () => number | Promise<number>;
  readStopRefusal: () => Promise<string | null>;
  stopAtomically: () => Promise<string | null>;
  persistEnabled: (enabled: boolean) => Promise<void>;
  runBackfill: () => Promise<ProtectionBackfillResult>;
};

export async function toggleProtection(
  input: ToggleProtectionInput,
  deps: ToggleProtectionDeps
): Promise<ToggleProtectionOutcome> {
  if (!input.hasToggleFields) return { kind: "unknown-subcommand" };

  if (input.command === "stop" && input.ownerOnly === true) {
    if (input.isOwner !== true) return { kind: "owner-only", subcommand: input.subcommand };
    if (input.confirmed !== true) return { kind: "confirmation-required", subcommand: input.subcommand };
  }

  if (input.command === "stop" && input.needsActiveIncident === true) {
    const reason = await deps.readStopRefusal();
    if (reason) return { kind: "stop-refused", subcommand: input.subcommand, reason };
  }

  if (input.command === "start") {
    const channelId = deps.readConfiguredChannel();
    if (!channelId) return { kind: "channel-not-set", subcommand: input.subcommand };

    const permissions = await deps.readChannelPermissions(channelId);
    if (permissions?.viewChannel !== true || permissions.sendMessages !== true || permissions.embedLinks !== true) {
      return { kind: "channel-missing-permissions" };
    }

    if (input.needsReadinessCheck) {
      const missing = deps.readiness.readinessGaps();
      if (missing.length > 0) return { kind: "not-ready", missing };
    }
  }

  if (input.command === "stop" && input.needsAtomicStop) {
    const cancelled = await deps.countActiveApprovals();
    let note: string | null = null;
    try {
      note = await deps.stopAtomically();
    } catch (error: unknown) {
      return { kind: "atomic-stop-failed", subcommand: input.subcommand, error };
    }
    return { kind: "stopped-with-cancellations", subcommand: input.subcommand, cancelled, note };
  }

  await deps.persistEnabled(input.command === "start");

  if (input.command === "start" && input.needsBackfill) {
    try {
      const result = await deps.runBackfill();
      return { kind: "started-with-backfill", subcommand: input.subcommand, result };
    } catch (error: unknown) {
      await deps.persistEnabled(false).catch((revertError: unknown) => {
        throw new Error(`${errorMessage(error)}; in plus, protectia a ramas pornita fiindca oprirea ei nu a putut fi salvata (${errorMessage(revertError)})`, { cause: error });
      });
      throw error;
    }
  }

  return {
    kind: "toggled",
    subcommand: input.subcommand,
    command: input.command,
    degraded: input.command === "start" ? deps.readiness.degradedReport() : null
  };
}
