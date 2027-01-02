"use strict";

import { createFailureLog } from "../../shared/failureLog.js";
import type { RememberUnfinishedSanction } from "../moderation-guard/unfinishedSanctions.js";
import { timeNow } from "../../shared/clock.js";
import type { FoundAuthor } from "../../shared/changeAuthor.js";
import { missedChangeNote } from "../change-review/missedChangeNote.js";
import type { ApprovedChange } from "../moderation-guard/permissionRequestRepository.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { decideChange, escalateRefusedInRaid, readGuardState, sanctionRefusedChange, type GuardSituationReader, type RefusedChange, type ReportRaidActor } from "../moderation-guard/guardedChangeReview.js";
import { describeSanctionOutcome, type SanctionServer } from "../moderation-guard/elevatedRoleSanction.js";

import type { RememberUnfinishedRefill } from "../resource-state/unfinishedRefills.js";
import { refillRecreatedCategory, type CategoryRefill } from "../resource-state/recreatedCategory.js";
import { STRUCTURE_ACTIONS, STRUCTURE_RESOURCE_KINDS } from "./serverStructureActions.js";
import { describeStructureRollback, executeStructureRollback, rollbackFailed } from "./serverStructureRollback.js";
import { correctsDuringRaid } from "../anti-raid/raidSurfaceEnforcement.js";

import type { StructureChangeKind } from "./serverStructureActions.js";
import type { StructureRollbackOutcome, StructureRollbackPort } from "./serverStructureRollback.js";
import type { ProtectedResourceSnapshot } from "../resource-state/resourceState.js";
import type { StructureSurface } from "../anti-raid/antiRaidDetection.js";
import { type DeferredText, msg, tr, translated } from "../../shared/language/botLanguage.js";

const STRUCTURE_LABELS: Record<StructureChangeKind, DeferredText> = {
  channelCreate: msg("canal creat"),
  channelDelete: msg("canal sters"),
  roleCreate: msg("rol creat"),
  roleDelete: msg("rol sters")
};

export interface StructureGuardGuild extends StructureRollbackPort, SanctionServer, CategoryRefill {
  id: string;
  ownerId: string | null;
  selfBotId?: string | null;
  changedAt: number;
  findStructureActor: (kind: StructureChangeKind, resourceId: string) => Promise<FoundAuthor | null>;
}

interface StructureGuardGate extends GuardSituationReader {
  consumeApproval: (
    guildId: string,
    actorId: string,
    resourceId: string,
    action: string,
    resourceKind: string,
    change: ApprovedChange
  ) => Promise<{ _id: string } | null>;
}

export interface ServerStructureGuardDeps {
  gate: StructureGuardGate;
  publish: (guildId: string, message: string) => Promise<unknown>;
  recordAudit: (guildId: string, entry: { userId: string; action: string; details: string }) => Promise<void>;
  signalAntiRaid: (
    guildId: string,
    resourceId: string,
    change: { surface: StructureSurface; action: string; actorId: string | null; approvalChecked: boolean; at: number }
  ) => Promise<unknown>;
  isProtectedResource: (guildId: string, resourceId: string) => Promise<boolean>;
  reportRaidActor: ReportRaidActor;
  rememberRecreated: (guildId: string, previousId: string, nextId: string) => Promise<unknown>;
  logger: LoggerFunction;
  retrySanctionLater: RememberUnfinishedSanction;
  retryRefillLater: RememberUnfinishedRefill;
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
  const failures = createFailureLog(deps.logger, "STRUCTURE_GUARD");
  const refusedCreations = new Map<string, Promise<boolean>>();

  function rememberCreation(key: string, review: Promise<StructureGuardOutcome>): void {
    refusedCreations.set(key, review.then(outcome => "rollback" in outcome && outcome.rollback !== null, failures.instead("review", false)));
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
    const outcome = await executeStructureRollback(guild, kind, resourceId, snapshot, translated(UNAPPROVED_STRUCTURE_REASON), failures);
    if (outcome.recreatedId) {
      await deps.rememberRecreated(guild.id, resourceId, outcome.recreatedId).catch(failures.instead("rememberRecreated", undefined, guild.id));
      if (kind === "channelDelete") await refillRecreatedCategory(guild, resourceId, outcome.recreatedId, deps);
    }
    if (!outcome.verified) {
      deps.logger("ERROR", "STRUCTURE_GUARD", "Revenirea structurii nu s-a confirmat", {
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
    refusal: RefusedChange,
    kind: StructureChangeKind,
    resourceId: string,
    reverted: StructureRollbackOutcome,
    missedAt: number | null = null
  ): Promise<void> {
    const { approvalReadable } = refusal;
    const outcome = await sanctionRefusedChange(refusal, {
      guildId: guild.id,
      scope: "STRUCTURE_GUARD",
      reason: translated(UNAPPROVED_STRUCTURE_REASON),
      logger: deps.logger,
      retryLater: deps.retrySanctionLater,
      server: guild
    });

    await deps.recordAudit(guild.id, {
      userId: actorId,
      action: reverted.verified ? "server-structure-unapproved-reverted" : "server-structure-unapproved",
      details: `tip=${kind}; resursa=${resourceId}; revenire=${reverted.operation}:${reverted.verified ? "confirmata" : "neconfirmata"}`
    }).catch(failures.instead("recordAudit", undefined, guild.id));

    const lines = [
      approvalReadable
        ? tr`<@${actorId}> a modificat structura serverului fara aprobare.`
        : tr`<@${actorId}> a modificat structura serverului, iar aprobarea nu a putut fi verificata.`,
      tr`Modificare: ${STRUCTURE_LABELS[kind]} \`${resourceId}\``,
      approvalReadable
        ? tr`Motiv: fara aprobare activa de tip server-structure`
        : tr`Motiv: aprobarea de tip server-structure nu a putut fi citita`,
      describeStructureRollback(reverted),
      describeSanctionOutcome(outcome),
      ...missedChangeNote(missedAt)
    ];
    await deps.publish(guild.id, lines.join("\n")).catch(failures.instead("publish", undefined, guild.id));
  }

  async function reportLateRollback(guildId: string, kind: StructureChangeKind, resourceId: string, reverted: StructureRollbackOutcome): Promise<void> {
    await deps.publish(guildId, [
      tr`Revenirea care nu reusise a fost incercata din nou.`,
      tr`Modificare: ${STRUCTURE_LABELS[kind]} \`${resourceId}\``,
      describeStructureRollback(reverted)
    ].join("\n")).catch(failures.instead("publish", undefined, guildId));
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
    }).catch(failures.instead("recordAudit", undefined, guildId));
    await deps.publish(guildId, [
      tr`Structura serverului a fost modificata, dar Audit Log nu a aratat autorul.`,
      tr`Modificare: ${STRUCTURE_LABELS[kind]} \`${resourceId}\``,
      describeStructureRollback(reverted),
      tr`Nimeni nu a fost sanctionat. Daca modificarea iti apartine, verifica permisiunea View Audit Log a botului si refa-o.`
    ].join("\n")).catch(failures.instead("publish", undefined, guildId));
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
    const protectionCheck = deleted
      ? deps.isProtectedResource(guild.id, resourceId).catch(failures.instead("isProtectedResource", false, guild.id))
      : Promise.resolve(false);
    const { mode } = await readGuardState(deps.gate, guild.id, failures);
    if (mode === "unreadable") {
      deps.logger("ERROR", "STRUCTURE_GUARD", "Setarile guard-ului nu au putut fi citite; modificarea de structura nu a fost verificata", {
        guildId: guild.id,
        resourceId,
        change: kind
      });
      return { kind: "guard-unavailable" };
    }
    const isProtected = await protectionCheck;
    if (isProtected && mode !== "off") return { kind: "protected-resource" };
    const found = await guild.findStructureActor(kind, resourceId).catch(failures.instead("guild.findStructureActor", null, guild.id));
    const actorId = found?.executorId ?? null;

    const mayBeApproved = mode !== "off" && !creationRefused && !managedByIntegration;
    const decision = await decideChange(guild, actorId, mayBeApproved
      ? author => deps.gate.consumeApproval(guild.id, author, resourceId, STRUCTURE_ACTIONS[kind], STRUCTURE_RESOURCE_KINDS[kind], {
        entryId: found?.entryId ?? null, madeAt: found?.madeAt ?? timeNow()
      })
      : null, failures.instead("consumeApproval", null, guild.id));
    if (decision.kind === "trusted") return { kind: "allowed-owner" };

    if (managedByIntegration) {
      await deps.signalAntiRaid(guild.id, resourceId, {
        surface: "role", action: STRUCTURE_ACTIONS[kind], actorId, approvalChecked: true, at: guild.changedAt
      }).catch(failures.instead("signalAntiRaid", undefined, guild.id));
      return { kind: "integration-role", actorId };
    }

    if (decision.kind === "approved") return { kind: "allowed-approval", requestId: decision.approval._id };

    await deps.signalAntiRaid(guild.id, resourceId, {
      surface: kind === "roleCreate" || kind === "roleDelete" ? "role" : "channel",
      action: STRUCTURE_ACTIONS[kind],
      actorId,
      approvalChecked: mode !== "off" && Boolean(actorId),
      at: guild.changedAt
    }).catch(failures.instead("signalAntiRaid", undefined, guild.id));

    if (mode === "off" || creationRefused) return { kind: "signalled", actorId, rollback: null };

    if (mode === "raid") {
      if (!correctsDuringRaid("server-structure", deleted ? "delete" : "change")) return { kind: "signalled", actorId, rollback: null };
      const revertedInRaid = await rollback(guild, kind, resourceId, snapshot);
      await escalateRefusedInRaid(deps.reportRaidActor, guild.id, decision, "server-structure", failures);
      return { kind: "signalled", actorId, rollback: revertedInRaid };
    }

    const reverted = await rollback(guild, kind, resourceId, snapshot);
    if (!actorId) {
      await reportUnknownActor(guild.id, kind, resourceId, reverted);
      return { kind: "signalled", actorId, rollback: reverted };
    }

    await sanction(guild, actorId, decision, kind, resourceId, reverted);
    return decision.approvalReadable
      ? { kind: "sanctioned", actorId, rollback: reverted }
      : { kind: "approval-unreadable", actorId, rollback: reverted };
  }

  async function reviewMissedChange(guild: StructureGuardGuild, { kind, resourceId, snapshot, author, reverted, reported }: MissedStructureChange): Promise<StructureGuardOutcome> {
    const decision = await decideChange(guild, author.executorId, requesterId => deps.gate
      .consumeApproval(guild.id, requesterId, resourceId, STRUCTURE_ACTIONS[kind], STRUCTURE_RESOURCE_KINDS[kind], author), failures.instead("consumeApproval", null, guild.id));
    if (decision.kind === "trusted") return { kind: "allowed-owner" };
    if (decision.kind === "approved") return { kind: "allowed-approval", requestId: decision.approval._id };
    if (!decision.approvalReadable) return { kind: "guard-unavailable" };
    const outcome = reverted ?? await rollback(guild, kind, resourceId, snapshot);
    if (reverted?.recreatedId && kind === "channelDelete") await refillRecreatedCategory(guild, resourceId, reverted.recreatedId, deps);
    if (!reported) await sanction(guild, author.executorId, decision, kind, resourceId, outcome, author.madeAt);
    else if (!rollbackFailed(outcome)) await reportLateRollback(guild.id, kind, resourceId, outcome);
    return { kind: "sanctioned", actorId: author.executorId, rollback: outcome };
  }

  return { handleStructureChange, reviewMissedChange };
}

interface MissedStructureChange {
  kind: StructureChangeKind;
  resourceId: string;
  snapshot: ProtectedResourceSnapshot | null;
  author: FoundAuthor;
  reverted: StructureRollbackOutcome | null;
  reported: boolean;
}

export interface ServerStructureGuardRuntime {
  handleStructureChange: (
    guild: StructureGuardGuild,
    kind: StructureChangeKind,
    resourceId: string,
    snapshot?: ProtectedResourceSnapshot | null,
    managedByIntegration?: boolean
  ) => Promise<StructureGuardOutcome>;
  reviewMissedChange: (guild: StructureGuardGuild, change: MissedStructureChange) => Promise<StructureGuardOutcome>;
}
