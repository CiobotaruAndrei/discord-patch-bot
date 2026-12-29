"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import { lookupApproval } from "../moderation-guard/approvalLookup.js";
import { type SanctionRole } from "../moderation-guard/elevatedRoleSanction.js";
import { APPROVAL_UNREADABLE_OUTCOME, describeSanctionOutcome, executeElevatedRoleSanction } from "../moderation-guard/elevatedRoleSanction.js";

import { STRUCTURE_ACTIONS, STRUCTURE_RESOURCE_KINDS } from "./serverStructureActions.js";
import { describeStructureRollback, executeStructureRollback } from "./serverStructureRollback.js";
import { correctsDuringRaid } from "../anti-raid/raidSurfaceEnforcement.js";

import type { StructureChangeKind } from "./serverStructureActions.js";
import type { StructureRollbackOutcome, StructureRollbackPort } from "./serverStructureRollback.js";
import type { ProtectedResourceSnapshot } from "../protected-resources/protectedResourceTypes.js";
import type { StructureSurface } from "../anti-raid/antiRaidDetection.js";
import { type DeferredText, msg, tr, translated } from "../../shared/language/botLanguage.js";

const STRUCTURE_LABELS: Record<StructureChangeKind, DeferredText> = {
  channelCreate: msg("canal creat"),
  channelDelete: msg("canal sters"),
  roleCreate: msg("rol creat"),
  roleDelete: msg("rol sters")
};

interface StructureGuardActor {
  roles: readonly SanctionRole[];
  removeRoles(roleIds: readonly string[], reason: string): Promise<unknown>;
}

export interface StructureGuardGuild extends StructureRollbackPort {
  id: string;
  ownerId: string | null;
  selfBotId?: string | null;
  botHighestRolePosition: number | null;
  everyoneRoleId: string;
  findStructureActor(kind: StructureChangeKind, resourceId: string): Promise<string | null>;
  resolveActor(actorId: string): Promise<StructureGuardActor | null>;
}

interface StructureGuardGate {
  readSituation(guildId: string): Promise<{ guardEnabled: boolean; raidConfirmed: boolean; unavailable?: boolean }>;
  consumeApproval(
    guildId: string,
    actorId: string,
    resourceId: string,
    action: string,
    resourceKind: string
  ): Promise<{ _id: string } | null>;
}

export interface ServerStructureGuardDeps {
  gate: StructureGuardGate;
  publish: (guildId: string, message: string) => Promise<unknown>;
  recordAudit: (guildId: string, entry: { userId: string; action: string; details: string }) => Promise<void>;
  signalAntiRaid: (
    guildId: string,
    resourceId: string,
    change: { surface: StructureSurface; action: string; actorId: string | null; approvalChecked: boolean }
  ) => Promise<unknown>;
  isProtectedResource?: (guildId: string, resourceId: string) => Promise<boolean>;
  reportRaidActor?: (guildId: string, actorId: string, surface: string) => Promise<unknown>;
  rememberRecreated?: (guildId: string, previousId: string, nextId: string) => Promise<unknown>;
  logger?: LoggerFunction;
}

export type StructureGuardOutcome =
  | { kind: "allowed-owner" }
  | { kind: "allowed-approval"; requestId: string }
  | { kind: "guard-unavailable" }
  | { kind: "protected-resource" }
  | { kind: "integration-role"; actorId: string | null }
  | { kind: "signalled"; actorId: string | null; rollback: StructureRollbackOutcome | null }
  | { kind: "approval-unreadable"; actorId: string; rollback: StructureRollbackOutcome }
  | { kind: "sanctioned"; actorId: string; rollback: StructureRollbackOutcome };

export const UNAPPROVED_STRUCTURE_REASON = msg("Protectie moderation-guard: modificare de structura fara aprobare de tip server-structure");

const MAX_REMEMBERED_CREATIONS = 500;

export function createServerStructureGuardRuntime(deps: ServerStructureGuardDeps) {
  const refusedCreations = new Map<string, Promise<boolean>>();

  function rememberCreation(key: string, review: Promise<StructureGuardOutcome>): void {
    refusedCreations.set(key, review.then(outcome => "rollback" in outcome && outcome.rollback !== null, () => false));
    for (const known of refusedCreations.keys()) {
      if (refusedCreations.size <= MAX_REMEMBERED_CREATIONS) return;
      refusedCreations.delete(known);
    }
  }

  async function rollback(
    guild: StructureGuardGuild,
    kind: StructureChangeKind,
    resourceId: string,
    snapshot: ProtectedResourceSnapshot | null
  ): Promise<StructureRollbackOutcome> {
    const outcome = await executeStructureRollback(guild, kind, resourceId, snapshot, translated(UNAPPROVED_STRUCTURE_REASON));
    if (outcome.recreatedId) await deps.rememberRecreated?.(guild.id, resourceId, outcome.recreatedId).catch(() => undefined);
    if (!outcome.verified) {
      deps.logger?.("ERROR", "STRUCTURE_GUARD", "Revenirea structurii nu s-a confirmat", {
        guildId: guild.id,
        kind,
        resourceId,
        operation: outcome.operation,
        attempted: outcome.attempted,
        reverted: outcome.reverted,
        reason: outcome.reason
      });
    }
    return outcome;
  }

  async function sanction(
    guild: StructureGuardGuild,
    actorId: string,
    kind: StructureChangeKind,
    resourceId: string,
    reverted: StructureRollbackOutcome,
    approvalReadable: boolean
  ): Promise<void> {
    const outcome = !approvalReadable ? APPROVAL_UNREADABLE_OUTCOME : await executeElevatedRoleSanction({
      resolveActor: () => guild.resolveActor(actorId),
      botHighestRolePosition: () => guild.botHighestRolePosition,
      everyoneRoleId: guild.everyoneRoleId,
      reason: translated(UNAPPROVED_STRUCTURE_REASON)
    });

    if (outcome.ownerInterventionRequired) {
      deps.logger?.("ERROR", "STRUCTURE_GUARD", "Sanctiunea autorului nu s-a aplicat complet", {
        guildId: guild.id,
        actorId,
        blocked: outcome.blocked.length,
        failed: outcome.failed.length,
        verified: outcome.verified
      });
    }

    await deps.recordAudit(guild.id, {
      userId: actorId,
      action: reverted.verified ? "server-structure-unapproved-reverted" : "server-structure-unapproved",
      details: `tip=${kind}; resursa=${resourceId}; revenire=${reverted.operation}:${reverted.verified ? "confirmata" : "neconfirmata"}`
    }).catch(() => undefined);

    const lines = [
      approvalReadable
        ? tr`<@${actorId}> a modificat structura serverului fara aprobare.`
        : tr`<@${actorId}> a modificat structura serverului, iar aprobarea nu a putut fi verificata.`,
      tr`Modificare: ${STRUCTURE_LABELS[kind]} \`${resourceId}\``,
      approvalReadable
        ? tr`Motiv: fara aprobare activa de tip server-structure`
        : tr`Motiv: aprobarea de tip server-structure nu a putut fi citita`,
      describeStructureRollback(reverted),
      describeSanctionOutcome(outcome)
    ];
    await deps.publish(guild.id, lines.join("\n")).catch(() => undefined);
  }

  async function reportUnknownActor(
    guildId: string,
    kind: StructureChangeKind,
    resourceId: string,
    reverted: StructureRollbackOutcome
  ): Promise<void> {
    await deps.recordAudit(guildId, {
      userId: "",
      action: reverted.verified ? "server-structure-unknown-actor-reverted" : "server-structure-unknown-actor",
      details: `tip=${kind}; resursa=${resourceId}; revenire=${reverted.operation}:${reverted.verified ? "confirmata" : "neconfirmata"}`
    }).catch(() => undefined);
    await deps.publish(guildId, [
      tr`Structura serverului a fost modificata, dar Audit Log nu a aratat autorul.`,
      tr`Modificare: ${STRUCTURE_LABELS[kind]} \`${resourceId}\``,
      describeStructureRollback(reverted),
      tr`Nimeni nu a fost sanctionat. Daca modificarea iti apartine, verifica permisiunea View Audit Log a botului si refa-o.`
    ].join("\n")).catch(() => undefined);
  }

  async function handleStructureChange(
    guild: StructureGuardGuild,
    kind: StructureChangeKind,
    resourceId: string,
    snapshot: ProtectedResourceSnapshot | null = null,
    managedByIntegration = false
  ): Promise<StructureGuardOutcome> {
    const key = `${guild.id}:${resourceId}`;
    if (kind === "channelCreate" || kind === "roleCreate") {
      const review = reviewChange(guild, kind, resourceId, snapshot, managedByIntegration, false);
      rememberCreation(key, review);
      return review;
    }
    const creationRefused = await refusedCreations.get(key) ?? false;
    refusedCreations.delete(key);
    return reviewChange(guild, kind, resourceId, snapshot, managedByIntegration, creationRefused);
  }

  async function reviewChange(
    guild: StructureGuardGuild,
    kind: StructureChangeKind,
    resourceId: string,
    snapshot: ProtectedResourceSnapshot | null,
    managedByIntegration: boolean,
    creationRefused: boolean
  ): Promise<StructureGuardOutcome> {
    const deleted = kind === "channelDelete" || kind === "roleDelete";
    const protectionCheck = deleted && deps.isProtectedResource
      ? deps.isProtectedResource(guild.id, resourceId).catch(() => false)
      : Promise.resolve(false);
    const situation = await deps.gate.readSituation(guild.id).catch(() => null);
    if (!situation || situation.unavailable) {
      deps.logger?.("ERROR", "STRUCTURE_GUARD", "Setarile guard-ului nu au putut fi citite; modificarea de structura nu a fost verificata", {
        guildId: guild.id,
        resourceId,
        change: kind
      });
      return { kind: "guard-unavailable" };
    }
    const isProtected = await protectionCheck;
    if (isProtected && situation.guardEnabled && !situation.raidConfirmed) return { kind: "protected-resource" };
    const actorId = await guild.findStructureActor(kind, resourceId).catch(() => null);

    if (actorId && ((guild.ownerId && actorId === guild.ownerId) || (guild.selfBotId && actorId === guild.selfBotId))) {
      return { kind: "allowed-owner" };
    }

    if (managedByIntegration) {
      await deps.signalAntiRaid(guild.id, resourceId, {
        surface: "role", action: STRUCTURE_ACTIONS[kind], actorId, approvalChecked: true
      }).catch(() => undefined);
      return { kind: "integration-role", actorId };
    }

    let approvalReadable = true;
    if (situation.guardEnabled && actorId && !creationRefused) {
      const lookup = await lookupApproval(() => deps.gate
        .consumeApproval(guild.id, actorId, resourceId, STRUCTURE_ACTIONS[kind], STRUCTURE_RESOURCE_KINDS[kind]));
      if (lookup.approval) return { kind: "allowed-approval", requestId: lookup.approval._id };
      approvalReadable = lookup.readable;
    }

    await deps.signalAntiRaid(guild.id, resourceId, {
      surface: kind === "roleCreate" || kind === "roleDelete" ? "role" : "channel",
      action: STRUCTURE_ACTIONS[kind],
      actorId,
      approvalChecked: situation.guardEnabled && Boolean(actorId)
    }).catch(() => undefined);

    if (!situation.guardEnabled || creationRefused) return { kind: "signalled", actorId, rollback: null };

    if (situation.raidConfirmed) {
      if (!correctsDuringRaid(isProtected ? "protected-resource" : "server-structure", deleted ? "delete" : "change")) return { kind: "signalled", actorId, rollback: null };
      const revertedInRaid = await rollback(guild, kind, resourceId, snapshot);
      if (actorId && approvalReadable) await deps.reportRaidActor?.(guild.id, actorId, "server-structure").catch(() => undefined);
      return { kind: "signalled", actorId, rollback: revertedInRaid };
    }

    const reverted = await rollback(guild, kind, resourceId, snapshot);
    if (!actorId) {
      await reportUnknownActor(guild.id, kind, resourceId, reverted);
      return { kind: "signalled", actorId, rollback: reverted };
    }

    await sanction(guild, actorId, kind, resourceId, reverted, approvalReadable);
    return approvalReadable
      ? { kind: "sanctioned", actorId, rollback: reverted }
      : { kind: "approval-unreadable", actorId, rollback: reverted };
  }

  return { handleStructureChange };
}

export interface ServerStructureGuardRuntime {
  handleStructureChange: (
    guild: StructureGuardGuild,
    kind: StructureChangeKind,
    resourceId: string,
    snapshot?: ProtectedResourceSnapshot | null,
    managedByIntegration?: boolean
  ) => Promise<StructureGuardOutcome>;
}
