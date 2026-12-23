"use strict";

import { lookupApproval } from "../permissions-and-delegation/approvalLookup.js";
import { createMassModerationRepository } from "./massModerationRepository.js";
import { approvalSlices, breachesThreshold, describeSlices, describeWindow, distinctTargets, withinWindow } from "./massModerationTypes.js";
import { type SanctionRole } from "../permissions-and-delegation/elevatedRoleSanction.js";
import { describeSanctionOutcome, executeElevatedRoleSanction } from "../permissions-and-delegation/elevatedRoleSanction.js";

import { attributedModerator } from "../../moderation/moderationAttribution.js";
import { errorMessage } from "../../../shared/errors.js";
import { createKeyedSerial } from "../../../shared/keyedSerial.js";

import type { MassModerationModelLike } from "./massModerationRepository.js";
import type { MassModerationAction, MassModerationEvent } from "./massModerationTypes.js";
import type { LogLevel } from "../../../shared/logging.js";

export interface MassModerationActor {
  roles: readonly SanctionRole[];
  removeRoles(roleIds: readonly string[], reason: string): Promise<unknown>;
}

export interface MassModerationGuild {
  id: string;
  ownerId: string | null;
  selfBotId?: string | null;
  botHighestRolePosition: number | null;
  everyoneRoleId: string;
  resolveActor(actorId: string): Promise<MassModerationActor | null>;
  liftBan(targetId: string, reason: string): Promise<boolean>;
}

export interface MassModerationGate {
  readSituation(guildId: string): Promise<{ guardEnabled: boolean; raidConfirmed: boolean; unavailable?: boolean }>;
  consumeApprovals(
    guildId: string,
    actorId: string,
    slices: readonly { action: string; amount: number }[]
  ): Promise<{ _id: string }[] | null>;
}

export interface MassModerationDeps {
  MassModerationModel: MassModerationModelLike;
  gate: MassModerationGate;
  publish: (guildId: string, message: string) => Promise<unknown>;
  recordAudit: (guildId: string, entry: { userId: string; action: string; details: string }) => Promise<void>;
  logger?: (level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>) => void;
  now?: () => number;
}

export type MassModerationOutcome =
  | { kind: "guard-disabled" }
  | { kind: "guard-unavailable" }
  | { kind: "raid-active" }
  | { kind: "below-threshold"; distinct: number }
  | { kind: "allowed-owner" }
  | { kind: "own-automatic-action" }
  | { kind: "allowed-approval"; requestId: string }
  | { kind: "approval-unreadable" }
  | { kind: "already-sanctioned"; liftedBan: boolean }
  | { kind: "sanctioned"; targets: readonly string[]; liftedBans: number; failedBans: number };

const REASON = "Protectie moderation-guard: moderare in masa fara aprobare de tip moderation-mass";

export function createMassModerationRuntime(deps: MassModerationDeps) {
  const windows = createMassModerationRepository(deps.MassModerationModel);
  const now = deps.now ?? Date.now;
  const inOrder = createKeyedSerial();

  async function rollbackBans(
    guild: MassModerationGuild,
    events: readonly MassModerationEvent[]
  ): Promise<{ lifted: number; failed: number }> {
    let lifted = 0;
    let failed = 0;
    for (const targetId of distinctTargets(events.filter(event => event.action === "ban"))) {
      const done = await guild.liftBan(targetId, REASON).catch(() => false);
      if (done) lifted += 1;
      else failed += 1;
    }
    return { lifted, failed };
  }

  async function sanction(
    guild: MassModerationGuild,
    actorId: string,
    events: readonly MassModerationEvent[]
  ): Promise<MassModerationOutcome> {
    const outcome = await executeElevatedRoleSanction({
      resolveActor: () => guild.resolveActor(actorId),
      botHighestRolePosition: guild.botHighestRolePosition,
      everyoneRoleId: guild.everyoneRoleId,
      reason: REASON
    });

    if (outcome.ownerInterventionRequired) {
      deps.logger?.("ERROR", "MASS_MODERATION", "Sanctiunea autorului nu s-a aplicat complet", {
        guildId: guild.id,
        actorId,
        blocked: outcome.blocked.length,
        failed: outcome.failed.length,
        verified: outcome.verified
      });
    }

    const bans = await rollbackBans(guild, events);
    const targets = distinctTargets(events);

    await deps.recordAudit(guild.id, {
      userId: actorId,
      action: "mass-moderation-sanctioned",
      details: `tinte=${targets.join(",")}; banuriRidicate=${bans.lifted}; banuriEsuate=${bans.failed}`
    }).catch(() => undefined);

    const lines = [
      `<@${actorId}> a moderat in masa fara aprobare.`,
      `Motiv: ${describeWindow(events)}, fara aprobare activa de tip moderation-mass`,
      bans.failed === 0
        ? bans.lifted > 0
          ? `Ban-urile au fost ridicate (${bans.lifted}); membrii trebuie reinvitati manual.`
          : "Nu existau ban-uri de ridicat; kick-urile nu pot fi anulate, membrii trebuie reinvitati manual."
        : `${bans.lifted} ban-uri ridicate, ${bans.failed} NU au putut fi ridicate; verificare manuala necesara.`,
      describeSanctionOutcome(outcome)
    ];
    await deps.publish(guild.id, lines.join("\n")).catch(() => undefined);

    return { kind: "sanctioned", targets, liftedBans: bans.lifted, failedBans: bans.failed };
  }

  async function rejectFurtherAction(
    guild: MassModerationGuild,
    actorId: string,
    input: { targetId: string; action: MassModerationAction }
  ): Promise<MassModerationOutcome> {
    if (input.action !== "ban") return { kind: "already-sanctioned", liftedBan: false };
    const liftedBan = await guild.liftBan(input.targetId, REASON).catch(() => false);
    await deps.recordAudit(guild.id, {
      userId: actorId,
      action: "mass-moderation-ban-after-sanction",
      details: `tinta=${input.targetId}; banRidicat=${liftedBan ? "da" : "nu"}`
    }).catch(() => undefined);
    await deps.publish(guild.id, liftedBan
      ? `<@${actorId}> a mai dat un ban dupa sanctiunea pentru moderare in masa. Banul lui <@${input.targetId}> a fost ridicat; membrul trebuie reinvitat manual.`
      : `<@${actorId}> a mai dat un ban dupa sanctiunea pentru moderare in masa. Banul lui <@${input.targetId}> NU a putut fi ridicat; verificare manuala necesara.`
    ).catch(() => undefined);
    return { kind: "already-sanctioned", liftedBan };
  }

  async function handleModerationAction(
    guild: MassModerationGuild,
    executorId: string,
    input: { auditId: string; targetId: string; action: MassModerationAction; reason?: string | null }
  ): Promise<MassModerationOutcome> {
    const current = new Date(now());
    const situation = await deps.gate.readSituation(guild.id).catch(() => null);
    if (!situation || situation.unavailable) {
      deps.logger?.("ERROR", "MASS_MODERATION", "Setarile guard-ului nu au putut fi citite; sanctiunea de moderare nu a fost numarata", {
        guildId: guild.id,
        targetId: input.targetId,
        action: input.action
      });
      return { kind: "guard-unavailable" };
    }
    if (!situation.guardEnabled) return { kind: "guard-disabled" };
    if (situation.raidConfirmed) return { kind: "raid-active" };
    const actorId = guild.selfBotId && executorId === guild.selfBotId ? attributedModerator(input.reason) : executorId;
    if (!actorId) return { kind: "own-automatic-action" };
    if (guild.ownerId && actorId === guild.ownerId) return { kind: "allowed-owner" };

    return inOrder(`${guild.id}:${actorId}`, () => judge(guild, actorId, input, current));
  }

  async function judge(
    guild: MassModerationGuild,
    actorId: string,
    input: { auditId: string; targetId: string; action: MassModerationAction },
    current: Date
  ): Promise<MassModerationOutcome> {
    const window = await windows.record(
      guild.id,
      actorId,
      { auditId: input.auditId, targetId: input.targetId, action: input.action },
      current
    );
    const events = withinWindow(window.events, current);
    if (!breachesThreshold(events)) return { kind: "below-threshold", distinct: distinctTargets(events).length };

    const slices = approvalSlices(events);
    const lookup = await lookupApproval(() => deps.gate
      .consumeApprovals(guild.id, actorId, slices.map(slice => ({ action: slice.action, amount: slice.targets.length }))));
    if (!lookup.readable) {
      deps.logger?.("ERROR", "MASS_MODERATION", "Aprobarile nu au putut fi citite; autorul nu a fost sanctionat", { guildId: guild.id, actorId });
      await deps.publish(guild.id, [
        `<@${actorId}> a moderat in masa (${describeWindow(events)}), dar aprobarile nu au putut fi citite.`,
        "Nicio sanctiune nu a fost aplicata si niciun ban nu a fost ridicat; ownerul verifica daca lotul era aprobat."
      ].join("\n")).catch(() => undefined);
      return { kind: "approval-unreadable" };
    }
    const approved = lookup.approval;
    if (approved) {
      await windows.clear(guild.id, actorId).catch(() => undefined);
      return { kind: "allowed-approval", requestId: approved.map(entry => entry._id).join(",") };
    }
    deps.logger?.("WARN", "MASS_MODERATION", "Lotul nu e acoperit complet de aprobari; nicio aprobare nu a fost consumata", {
      guildId: guild.id,
      actorId,
      lot: describeSlices(slices)
    });

    const claimed = await windows.claimSanction(guild.id, actorId, current).catch((error: unknown) => {
      deps.logger?.("ERROR", "MASS_MODERATION", "Sanctiunea nu a putut fi marcata; se aplica oricum, fiindca lotul nu are aprobare", {
        guildId: guild.id,
        actorId,
        error: errorMessage(error)
      });
      return true;
    });
    if (!claimed) return rejectFurtherAction(guild, actorId, input);

    return sanction(guild, actorId, events);
  }

  return { handleModerationAction };
}

export interface MassModerationGatewayRuntime {
  handleModerationAction: (
    guild: MassModerationGuild,
    actorId: string,
    input: { auditId: string; targetId: string; action: MassModerationAction; reason?: string | null }
  ) => Promise<MassModerationOutcome>;
}
