"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import { createKeyedSerial } from "../../shared/keyedSerial.js";
import { lookupApproval } from "../moderation-guard/approvalLookup.js";
import { memberOf } from "../../shared/unknownValues.js";
import { createProtectedResourceRepository } from "./protectedResourceRepository.js";
import { acceptActions, diffSnapshot } from "./protectedResourceTypes.js";
import { withRaidLockdown } from "./raidLockdownView.js";
import { renderIncident } from "./protectedResourceSanction.js";
import { auditEventsFor } from "./protectedResourceAuditEvents.js";
import { RESOURCE_CHANGE_ACTIONS } from "./protectedResourceTypes.js";
import { ACTOR_UNKNOWN_OUTCOME, APPROVAL_UNREADABLE_OUTCOME, executeElevatedRoleSanction } from "../moderation-guard/elevatedRoleSanction.js";
import { correctsDuringRaid, describeRaidCorrection } from "../anti-raid/raidSurfaceEnforcement.js";

import type { ProtectedResourceModelLike } from "./protectedResourceRepository.js";
import type { ProtectedResourceRecord, ProtectedResourceSnapshot, ResourceChangeAction } from "./protectedResourceTypes.js";
import type { SanctionRole } from "../moderation-guard/elevatedRoleSanction.js";
import type { SanctionOutcome } from "../moderation-guard/elevatedRoleSanction.js";
import { tr } from "../../shared/language/botLanguage.js";

interface ProtectedResourceGuardGate {
  readSituation(guildId: string): Promise<{ guardEnabled: boolean; raidConfirmed: boolean; unavailable?: boolean }>;
  consumeResourceApproval(
    guildId: string,
    requesterId: string,
    resourceId: string,
    actions: readonly string[]
  ): Promise<{ _id: string }[] | null>;
}

interface ProtectedActor {
  id: string;
  roles: readonly SanctionRole[];
  removeRoles(roleIds: readonly string[], reason: string): Promise<unknown>;
}

interface RecreatedRole {
  roleId: string | null;
  positioned: boolean;
}

export interface ProtectedResourceGuild {
  id: string;
  ownerId?: string | null;
  selfBotId?: string | null;
  everyoneRoleId: string;
  botHighestRolePosition: number | null;
  resolveActor(actorId: string): Promise<ProtectedActor | null>;
  findAuditActor(resourceId: string, events: readonly number[], actions?: readonly ResourceChangeAction[]): Promise<string | null>;
  hasChannel(channelId: string): boolean;
  restoreChannel(resourceId: string, snapshot: ProtectedResourceSnapshot): Promise<boolean>;
  restoreRole(resourceId: string, snapshot: ProtectedResourceSnapshot): Promise<boolean>;
  recreateChannel(snapshot: ProtectedResourceSnapshot): Promise<string | null>;
  recreateRole(snapshot: ProtectedResourceSnapshot): Promise<RecreatedRole>;
}

export interface ProtectedResourceRuntimeDeps {
  ProtectedResourceModel: ProtectedResourceModelLike;
  guard: ProtectedResourceGuardGate;
  publish(guildId: string, body: string): Promise<unknown>;
  signalAntiRaid?: (guildId: string, resourceId: string, change: { surface: "channel" | "role"; actorId: string | null }) => Promise<unknown>;
  rememberRecreated?: (guildId: string, previousId: string, nextId: string) => Promise<unknown>;
  logger?: LoggerFunction;
  now?: () => number;
}

export type EnforcementOutcome =
  | { kind: "not-protected" }
  | { kind: "guard-off" }
  | { kind: "guard-unavailable" }
  | { kind: "raid-active"; corrected: boolean; restored: boolean }
  | { kind: "no-change" }
  | { kind: "position-shifted" }
  | { kind: "category-deleted" }
  | { kind: "allowed-owner" }
  | { kind: "allowed-approval"; requestId: string }
  | { kind: "actor-unknown"; actions: readonly string[]; restored: boolean; recreatedId: string | null }
  | { kind: "corrected"; actions: readonly string[]; restored: boolean; recreatedId: string | null };

const onlyRepositioned = (actions: readonly string[]): boolean => actions.length === 1 && actions[0] === "reposition";

function leftByDeletedCategory(
  guild: Pick<ProtectedResourceGuild, "hasChannel">,
  before: ProtectedResourceSnapshot,
  live: ProtectedResourceSnapshot,
  actions: readonly string[]
): boolean {
  return before.parentId !== null && live.parentId === null
    && actions.every(action => action === "move" || action === "reposition")
    && !guild.hasChannel(before.parentId);
}

function approvalActions(actions: readonly string[]): readonly string[] {
  if (actions.length === 0) return ["permissions"];
  return actions.includes("move") ? actions.filter(action => action !== "reposition") : actions;
}

function resourceActions(actions: readonly string[]): ResourceChangeAction[] {
  return actions.flatMap(action => {
    const known = memberOf(RESOURCE_CHANGE_ACTIONS, action);
    return known ? [known] : [];
  });
}

export function createProtectedResourceRuntime(deps: ProtectedResourceRuntimeDeps) {
  const repository = createProtectedResourceRepository(deps.ProtectedResourceModel);
  const now = deps.now ?? Date.now;
  const inOrder = createKeyedSerial();

  async function readRecord(
    guildId: string,
    resourceId: string
  ): Promise<{ record: ProtectedResourceRecord | null; unreadable: boolean }> {
    try {
      return { record: await repository.read(guildId, resourceId), unreadable: false };
    } catch (error: unknown) {
      deps.logger?.("WARN", "PROTECTED_RESOURCE", "Nu s-a putut verifica daca resursa este protejata; modificarea nu a fost evaluata", {
        guildId,
        resourceId,
        error: error instanceof Error ? error.message : String(error)
      });
      return { record: null, unreadable: true };
    }
  }

  async function gateOpen(guildId: string, resourceId: string): Promise<EnforcementOutcome | null> {
    const situation = await deps.guard.readSituation(guildId).catch(() => null);
    if (!situation || situation.unavailable) {
      deps.logger?.("ERROR", "PROTECTED_RESOURCE", "Setarile guard-ului nu au putut fi citite; modificarea resursei protejate nu a fost verificata", { guildId, resourceId });
      return { kind: "guard-unavailable" };
    }
    if (!situation.guardEnabled) return { kind: "guard-off" };
    if (situation.raidConfirmed) return { kind: "raid-active", corrected: false, restored: false };
    return null;
  }

  async function authorize(
    guild: ProtectedResourceGuild,
    record: ProtectedResourceRecord,
    actions: readonly string[]
  ): Promise<{ outcome: EnforcementOutcome } | { actorId: string | null; approvalReadable: boolean }> {
    const changes = resourceActions(actions);
    const actorId = await guild
      .findAuditActor(record.resourceId, auditEventsFor(record.type, changes), changes)
      .catch(() => null);
    if (!actorId) return { actorId: null, approvalReadable: true };
    if ((guild.ownerId && actorId === guild.ownerId) || (guild.selfBotId && actorId === guild.selfBotId)) {
      return { outcome: { kind: "allowed-owner" } };
    }

    const requested = approvalActions(actions);
    const lookup = await lookupApproval(() => deps.guard
      .consumeResourceApproval(guild.id, actorId, record.resourceId, requested));
    const approvals = lookup.approval;
    if (approvals && approvals.length === requested.length) {
      return { outcome: { kind: "allowed-approval", requestId: approvals.map(entry => entry._id).join(",") } };
    }
    return { actorId, approvalReadable: lookup.readable };
  }

  async function sanction(
    guild: ProtectedResourceGuild,
    actorId: string | null,
    record: ProtectedResourceRecord,
    actions: readonly string[],
    restored: boolean,
    recreatedId: string | null,
    approvalReadable = true
  ): Promise<SanctionOutcome> {
    const outcome = !approvalReadable ? APPROVAL_UNREADABLE_OUTCOME : actorId
      ? await executeElevatedRoleSanction({
        resolveActor: () => guild.resolveActor(actorId),
        botHighestRolePosition: () => guild.botHighestRolePosition,
        everyoneRoleId: guild.everyoneRoleId,
        reason: tr`Protectie resurse: modificare neautorizata a unei resurse protejate`
      })
      : ACTOR_UNKNOWN_OUTCOME;

    const storedId = recreatedId ?? record.resourceId;
    if (outcome.ownerInterventionRequired) {
      await repository.markOwnerInterventionRequired(guild.id, storedId, new Date(now())).catch(() => false);
      deps.logger?.("ERROR", "PROTECTED_RESOURCE", "Sanctiunea autorului nu s-a aplicat complet", {
        guildId: guild.id,
        actorId,
        resourceId: record.resourceId,
        blocked: outcome.blocked.length,
        failed: outcome.failed.length,
        verified: outcome.verified
      });
    } else {
      await repository.clearOwnerIntervention(guild.id, storedId).catch(() => false);
    }

    await deps
      .publish(guild.id, renderIncident({
        actorId,
        resourceLabel: `${record.type} \`${record.resourceId}\` (${record.snapshot.name || tr`fara nume salvat`})`,
        actions,
        restored,
        recreatedId,
        outcome
      }))
      .catch(() => undefined);

    return outcome;
  }

  async function correctDuringRaid(
    guild: ProtectedResourceGuild,
    record: ProtectedResourceRecord,
    observed: ProtectedResourceSnapshot,
    resourceId: string
  ): Promise<EnforcementOutcome> {
    const expected = record.type === "role" ? record.snapshot : withRaidLockdown(record.snapshot, observed, guild);
    const actions = diffSnapshot(expected, observed);
    if (actions.length === 0 || onlyRepositioned(actions)) return { kind: "raid-active", corrected: false, restored: false };

    if (!correctsDuringRaid("protected-resource", "change")) {
      return { kind: "raid-active", corrected: false, restored: false };
    }

    const restored = record.type === "role"
      ? await guild.restoreRole(resourceId, expected).catch(() => false)
      : await guild.restoreChannel(resourceId, expected).catch(() => false);
    if (restored) await repository.markRestored(guild.id, resourceId, new Date(now())).catch(() => false);

    if (!restored) {
      deps.logger?.("ERROR", "PROTECTED_RESOURCE", "Corectia in raid a esuat; snapshotul ramane neschimbat", {
        guildId: guild.id,
        resourceId,
        actions: [...actions]
      });
    }

    await deps
      .publish(guild.id, [
        tr`Resursa protejata \`${resourceId}\` a fost modificata in timpul unui raid confirmat.`,
        tr`Modificari: ${actions.join(", ")}`,
        describeRaidCorrection("protected-resource", "change"),
        restored ? "" : tr`Restaurarea NU a reusit; resursa ramane in planul de recovery.`
      ].filter(line => line.length > 0).join("\n"))
      .catch(() => undefined);

    return { kind: "raid-active", corrected: true, restored };
  }

  function handleResourceUpdate(
    guild: ProtectedResourceGuild,
    resourceId: string,
    live: ProtectedResourceSnapshot,
    before: ProtectedResourceSnapshot | null = null
  ): Promise<EnforcementOutcome> {
    return inOrder(`${guild.id}:${resourceId}`, () => reviewUpdate(guild, resourceId, live, before));
  }

  function handleResourceDelete(guild: ProtectedResourceGuild, resourceId: string): Promise<EnforcementOutcome> {
    return inOrder(`${guild.id}:${resourceId}`, () => reviewDelete(guild, resourceId));
  }

  async function followPosition(guild: ProtectedResourceGuild, record: ProtectedResourceRecord, position: number | null): Promise<ProtectedResourceRecord> {
    const snapshot = { ...record.snapshot, position };
    await repository.refreshSnapshot(guild.id, record.resourceId, snapshot, new Date(now())).catch(() => false);
    return { ...record, snapshot };
  }

  async function reviewUpdate(
    guild: ProtectedResourceGuild,
    resourceId: string,
    live: ProtectedResourceSnapshot,
    before: ProtectedResourceSnapshot | null
  ): Promise<EnforcementOutcome> {
    const { record: stored, unreadable } = await readRecord(guild.id, resourceId);
    if (unreadable) return { kind: "guard-unavailable" };
    if (!stored) return { kind: "not-protected" };
    const { position } = live;
    const shiftedEarlier = before !== null && position !== stored.snapshot.position && before.position === position;
    const record = shiftedEarlier ? await followPosition(guild, stored, position) : stored;

    const blocked = await gateOpen(guild.id, resourceId);
    if (blocked) {
      if (blocked.kind === "guard-unavailable") return blocked;
      if (blocked.kind !== "raid-active") {
        await repository.refreshSnapshot(guild.id, resourceId, live, new Date(now())).catch(() => false);
        return blocked;
      }
      return correctDuringRaid(guild, record, live, resourceId);
    }

    const changedNow = before ? diffSnapshot(before, live) : null;
    const actions = diffSnapshot(record.snapshot, live).filter(action => changedNow === null || changedNow.includes(action));
    if (actions.length === 0) return { kind: "no-change" };

    const decision = await authorize(guild, record, actions);
    if ("outcome" in decision) {
      const accepted = decision.outcome.kind === "allowed-approval" ? acceptActions(record.snapshot, live, actions) : live;
      await repository.refreshSnapshot(guild.id, resourceId, accepted, new Date(now())).catch(() => false);
      return decision.outcome;
    }

    if (!decision.actorId) {
      if (onlyRepositioned(actions)) {
        await followPosition(guild, record, position);
        return { kind: "position-shifted" };
      }
      if (leftByDeletedCategory(guild, record.snapshot, live, actions)) {
        await repository.refreshSnapshot(guild.id, resourceId, live, new Date(now())).catch(() => false);
        return { kind: "category-deleted" };
      }
      await sanction(guild, null, record, actions, false, null);
      return { kind: "actor-unknown", actions, restored: false, recreatedId: null };
    }

    const restored = record.type === "role"
      ? await guild.restoreRole(resourceId, record.snapshot).catch(() => false)
      : await guild.restoreChannel(resourceId, record.snapshot).catch(() => false);
    if (restored) await repository.markRestored(guild.id, resourceId, new Date(now())).catch(() => false);

    await sanction(guild, decision.actorId, record, actions, restored, null, decision.approvalReadable);
    return { kind: "corrected", actions, restored, recreatedId: null };
  }

  async function reviewDelete(guild: ProtectedResourceGuild, resourceId: string): Promise<EnforcementOutcome> {
    const { record, unreadable } = await readRecord(guild.id, resourceId);
    if (unreadable) return { kind: "guard-unavailable" };
    if (!record) return { kind: "not-protected" };

    const blocked = await gateOpen(guild.id, resourceId);
    if (blocked) {
      if (blocked.kind === "guard-unavailable") return blocked;
      if (blocked.kind === "raid-active") {
        await repository.markDeletedDuringRaid(guild.id, resourceId, new Date(now())).catch(() => false);
        return { kind: "raid-active", corrected: false, restored: false };
      }
      await repository.remove(guild.id, resourceId).catch(() => false);
      return blocked;
    }

    const decision = await authorize(guild, record, ["delete"]);
    if ("outcome" in decision) {
      if (decision.outcome.kind === "allowed-owner" || decision.outcome.kind === "allowed-approval") {
        await repository.remove(guild.id, resourceId).catch(() => false);
      }
      return decision.outcome;
    }

    await deps.signalAntiRaid?.(guild.id, resourceId, {
      surface: record.type === "role" ? "role" : "channel",
      actorId: decision.actorId
    }).catch(() => undefined);

    if (!decision.actorId) {
      await sanction(guild, null, record, ["delete"], false, null);
      return { kind: "actor-unknown", actions: ["delete"], restored: false, recreatedId: null };
    }

    const recreatedRole = record.type === "role" ? await guild.recreateRole(record.snapshot).catch(() => null) : null;
    const recreatedId = record.type === "role"
      ? recreatedRole?.roleId ?? null
      : await guild.recreateChannel(record.snapshot).catch(() => null);
    let stillProtected = true;
    if (recreatedId) {
      stillProtected = await repository.rebind(guild.id, resourceId, recreatedId, new Date(now())).then(rebound => rebound !== null, () => false);
      await deps.rememberRecreated?.(guild.id, resourceId, recreatedId).catch(() => undefined);
    } else {
      deps.logger?.("WARN", "PROTECTED_RESOURCE", "Resursa protejata nu a putut fi recreata din snapshot", {
        guildId: guild.id,
        resourceId
      });
    }

    await sanction(guild, decision.actorId, record, ["delete"], Boolean(recreatedId), recreatedId, decision.approvalReadable);
    if (recreatedId && recreatedRole?.positioned === false) {
      await deps.publish(guild.id, tr`Rolul recreat \`${recreatedId}\` nu a putut fi mutat la locul lui (probabil era peste rolul botului). Muta-l manual.`).catch(() => undefined);
    }
    if (recreatedId && !stillProtected) {
      await deps.publish(guild.id, tr`Resursa recreata \`${recreatedId}\` NU mai este protejata: baza de date nu a salvat ID-ul nou. Scoate \`${resourceId}\` cu \`/protected-resource action:remove\` si adauga ID-ul nou.`).catch(() => undefined);
    }
    return { kind: "corrected", actions: ["delete"], restored: Boolean(recreatedId), recreatedId };
  }

  return { handleResourceUpdate, handleResourceDelete };
}

export type ProtectedResourceRuntime = ReturnType<typeof createProtectedResourceRuntime>;
