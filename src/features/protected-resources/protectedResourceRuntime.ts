"use strict";

import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createKeyedSerial } from "../../shared/keyedSerial.js";
import { decideChange, escalateRefusedInRaid, readGuardState, sanctionRefusedChange, type GuardSituationReader, type RefusedChange, type ReportRaidActor } from "../moderation-guard/guardedChangeReview.js";
import { memberOf } from "../../shared/unknownValues.js";
import { createProtectedResourceRepository } from "./protectedResourceRepository.js";
import { acceptActions, diffSnapshot, withUntrackedFields } from "../resource-state/resourceState.js";
import { withPermissionChange } from "../resource-state/permissionChange.js";
import { withRaidLockdown } from "./raidLockdownView.js";
import { renderIncident } from "./protectedResourceSanction.js";
import { refillRecreatedCategory, type CategoryRefill } from "../resource-state/recreatedCategory.js";
import { auditEventsFor } from "../resource-state/changeEvidence.js";
import { changeLimitedTo, type RememberPermittedChange } from "../anti-raid/permittedChanges.js";
import { RESOURCE_CHANGE_ACTIONS } from "../resource-state/resourceState.js";
import { correctsDuringRaid, describeRaidCorrection } from "../anti-raid/raidSurfaceEnforcement.js";

import type { ProtectedResourceModelLike } from "./protectedResourceRepository.js";
import type { ProtectedResourceRecord } from "./protectedResourceTypes.js";
import type { ProtectedResourceSnapshot, ResourceChangeAction } from "../resource-state/resourceState.js";
import type { SanctionOutcome, SanctionServer } from "../moderation-guard/elevatedRoleSanction.js";
import { tr } from "../../shared/language/botLanguage.js";

interface ProtectedResourceGuardGate extends GuardSituationReader {
  consumeResourceApproval(
    guildId: string,
    requesterId: string,
    resourceId: string,
    actions: readonly string[]
  ): Promise<{ _id: string }[] | null>;
}

interface RecreatedRole {
  roleId: string | null;
  positioned: boolean;
}

export interface ProtectedResourceGuild extends SanctionServer, CategoryRefill {
  id: string;
  ownerId?: string | null;
  selfBotId?: string | null;
  eventTime?: number;
  findAuditActor(resourceId: string, events: readonly number[], actions?: readonly ResourceChangeAction[], after?: ProtectedResourceSnapshot, before?: ProtectedResourceSnapshot | null): Promise<string | null>;
  liveState?(resourceId: string): ProtectedResourceSnapshot | null;
  restoredState?(resourceId: string): ProtectedResourceSnapshot | null;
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
  reportRaidActor?: ReportRaidActor;
  rememberPermitted?: RememberPermittedChange;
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

function withExistingParent(
  guild: Pick<ProtectedResourceGuild, "hasChannel">,
  record: ProtectedResourceRecord,
  before: ProtectedResourceSnapshot | null,
  live: ProtectedResourceSnapshot
): ProtectedResourceRecord {
  const usable = (parentId: string | null): boolean => parentId === null || guild.hasChannel(parentId);
  if (usable(record.snapshot.parentId)) return record;
  return { ...record, snapshot: { ...record.snapshot, parentId: before && usable(before.parentId) ? before.parentId : live.parentId } };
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
  const now = deps.now ?? timeNow;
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
    const { mode } = await readGuardState(deps.guard, guildId);
    if (mode === "unreadable") {
      deps.logger?.("ERROR", "PROTECTED_RESOURCE", "Setarile guard-ului nu au putut fi citite; modificarea resursei protejate nu a fost verificata", { guildId, resourceId });
      return { kind: "guard-unavailable" };
    }
    if (mode === "off") return { kind: "guard-off" };
    if (mode === "raid") return { kind: "raid-active", corrected: false, restored: false };
    return null;
  }

  async function authorize(
    guild: ProtectedResourceGuild,
    record: ProtectedResourceRecord,
    actions: readonly string[],
    after?: ProtectedResourceSnapshot,
    before?: ProtectedResourceSnapshot | null
  ): Promise<{ outcome: EnforcementOutcome; byBot: boolean } | RefusedChange> {
    const changes = resourceActions(actions);
    const actorId = await guild
      .findAuditActor(record.resourceId, auditEventsFor(record.type, changes), changes, after, before)
      .catch(() => null);
    const requested = approvalActions(actions);
    const decision = await decideChange(guild, actorId, async author => {
      const approvals = await deps.guard.consumeResourceApproval(guild.id, author, record.resourceId, requested);
      return approvals?.length === requested.length ? approvals : null;
    });
    if (decision.kind === "trusted") return { outcome: { kind: "allowed-owner" }, byBot: actorId === guild.selfBotId };
    if (decision.kind === "approved") return { outcome: { kind: "allowed-approval", requestId: decision.approval.map(entry => entry._id).join(",") }, byBot: false };
    return decision;
  }

  async function sanction(
    guild: ProtectedResourceGuild,
    refusal: RefusedChange,
    record: ProtectedResourceRecord,
    actions: readonly string[],
    restored: boolean,
    recreatedId: string | null
  ): Promise<SanctionOutcome> {
    const { actorId } = refusal;
    const outcome = await sanctionRefusedChange(refusal, {
      guildId: guild.id,
      scope: "PROTECTED_RESOURCE",
      reason: tr`Protectie resurse: modificare neautorizata a unei resurse protejate`,
      logger: deps.logger,
      server: guild
    });

    const storedId = recreatedId ?? record.resourceId;
    if (outcome.ownerInterventionRequired) {
      await repository.markOwnerInterventionRequired(guild.id, storedId, new Date(now())).catch(() => false);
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

  async function rememberApproved(
    guild: ProtectedResourceGuild,
    record: ProtectedResourceRecord,
    outcome: EnforcementOutcome,
    actions: readonly ResourceChangeAction[],
    before: ProtectedResourceSnapshot | null,
    after: ProtectedResourceSnapshot | null
  ): Promise<void> {
    if (outcome.kind !== "allowed-approval" || (after && !before)) return;
    await deps.rememberPermitted?.(guild.id, {
      at: new Date(guild.eventTime ?? now()),
      kind: record.type === "role" ? "role" : "channel",
      resourceId: record.resourceId,
      before,
      after: before && after ? changeLimitedTo(actions, before, after) : null
    }).catch(() => undefined);
  }

  async function correctDuringRaid(
    guild: ProtectedResourceGuild,
    record: ProtectedResourceRecord,
    observed: ProtectedResourceSnapshot,
    before: ProtectedResourceSnapshot | null
  ): Promise<EnforcementOutcome> {
    const { resourceId } = record;
    const expectedFor = (state: ProtectedResourceSnapshot): ProtectedResourceSnapshot =>
      record.type === "role" ? record.snapshot : withRaidLockdown(record.snapshot, state, guild);
    const expected = expectedFor(observed);
    const actions = diffSnapshot(expected, observed);
    if (actions.length === 0 || onlyRepositioned(actions)) return { kind: "raid-active", corrected: false, restored: false };

    if (!correctsDuringRaid("protected-resource", "change")) {
      return { kind: "raid-active", corrected: false, restored: false };
    }

    const changedNow = before ? diffSnapshot(before, observed) : actions;
    const authored = actions.filter(action => changedNow.includes(action));
    const decision = authored.length > 0 ? await authorize(guild, record, authored, observed, before) : null;
    if (decision && "outcome" in decision) {
      await rememberApproved(guild, record, decision.outcome, authored, before, observed);
      const accepted = acceptActions(record.snapshot, observed, authored.filter(action => action !== "permissions"));
      const kept = before && !decision.byBot && authored.includes("permissions") ? withPermissionChange(accepted, before, observed) : accepted;
      if (diffSnapshot(record.snapshot, kept).length > 0) await repository.changeSnapshot(guild.id, resourceId, record.snapshot, kept, new Date(now())).catch(() => false);
      return decision.outcome;
    }
    const current = guild.liveState?.(resourceId) ?? observed;
    const leftByBot = decision?.actorId === null ? guild.restoredState?.(resourceId) ?? null : null;
    if (leftByBot && diffSnapshot(leftByBot, current).every(action => action === "reposition")) return { kind: "raid-active", corrected: false, restored: false };

    const target = withUntrackedFields(expectedFor(current), current) ?? expectedFor(current);
    const remaining = diffSnapshot(target, current);
    if (remaining.length === 0 || onlyRepositioned(remaining)) {
      if (decision) await escalateRefusedInRaid(deps.reportRaidActor, guild.id, decision, "protected-resource");
      return { kind: "raid-active", corrected: false, restored: false };
    }

    const restored = record.type === "role"
      ? await guild.restoreRole(resourceId, target).catch(() => false)
      : await guild.restoreChannel(resourceId, target).catch(() => false);
    if (restored) await repository.markRestored(guild.id, resourceId, new Date(now())).catch(() => false);

    if (!restored) {
      deps.logger?.("ERROR", "PROTECTED_RESOURCE", "Corectia in raid a esuat; snapshotul ramane neschimbat", {
        guildId: guild.id,
        resourceId,
        actions: [...actions]
      });
    }

    if (decision) await escalateRefusedInRaid(deps.reportRaidActor, guild.id, decision, "protected-resource");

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
    await repository.changeSnapshot(guild.id, record.resourceId, record.snapshot, snapshot, new Date(now())).catch(() => false);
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
    const known = withExistingParent(guild, stored, before, live);
    const shiftedEarlier = before !== null && position !== known.snapshot.position && before.position === position;
    const record = shiftedEarlier ? await followPosition(guild, known, position) : known;
    const followUntracked = async (): Promise<void> => {
      const followed = withUntrackedFields(record.snapshot, guild.liveState?.(resourceId) ?? live);
      if (followed) await repository.changeSnapshot(guild.id, resourceId, record.snapshot, followed, new Date(now())).catch(() => false);
    };

    const blocked = await gateOpen(guild.id, resourceId);
    if (blocked) {
      if (blocked.kind === "guard-unavailable") return blocked;
      if (blocked.kind !== "raid-active") {
        await repository.changeSnapshot(guild.id, resourceId, record.snapshot, live, new Date(now())).catch(() => false);
        return blocked;
      }
      const outcome = await correctDuringRaid(guild, record, live, before);
      if (outcome.kind === "raid-active") await followUntracked();
      return outcome;
    }

    const changedNow = before ? diffSnapshot(before, live) : null;
    const actions = diffSnapshot(record.snapshot, live).filter(action => changedNow === null || changedNow.includes(action));
    if (actions.length === 0) {
      await followUntracked();
      return { kind: "no-change" };
    }

    const decision = await authorize(guild, record, actions, live, before);
    if ("outcome" in decision) {
      await rememberApproved(guild, record, decision.outcome, actions, before, live);
      const accepted = decision.outcome.kind === "allowed-approval" ? acceptActions(record.snapshot, live, actions) : live;
      await repository.changeSnapshot(guild.id, resourceId, record.snapshot, accepted, new Date(now())).catch(() => false);
      return decision.outcome;
    }

    if (!decision.actorId) {
      if (onlyRepositioned(actions)) {
        await followPosition(guild, record, position);
        return { kind: "position-shifted" };
      }
      if (leftByDeletedCategory(guild, record.snapshot, live, actions)) {
        await followPosition(guild, record, position);
        return { kind: "category-deleted" };
      }
      await sanction(guild, decision, record, actions, false, null);
      return { kind: "actor-unknown", actions, restored: false, recreatedId: null };
    }

    const restored = record.type === "role"
      ? await guild.restoreRole(resourceId, record.snapshot).catch(() => false)
      : await guild.restoreChannel(resourceId, record.snapshot).catch(() => false);
    if (restored) await repository.markRestored(guild.id, resourceId, new Date(now())).catch(() => false);

    await sanction(guild, decision, record, actions, restored, null);
    return { kind: "corrected", actions, restored, recreatedId: null };
  }

  async function signalDeletion(guildId: string, record: ProtectedResourceRecord, actorId: string | null): Promise<void> {
    const surface = record.type === "role" ? "role" : "channel";
    await deps.signalAntiRaid?.(guildId, record.resourceId, { surface, actorId }).catch(() => undefined);
  }

  async function reviewDelete(guild: ProtectedResourceGuild, resourceId: string): Promise<EnforcementOutcome> {
    const { record, unreadable } = await readRecord(guild.id, resourceId);
    if (unreadable) return { kind: "guard-unavailable" };
    if (!record) return { kind: "not-protected" };

    const blocked = await gateOpen(guild.id, resourceId);
    if (blocked) {
      if (blocked.kind === "guard-unavailable") return blocked;
      if (blocked.kind === "raid-active") {
        const decision = await authorize(guild, record, ["delete"]);
        if ("outcome" in decision) {
          await rememberApproved(guild, record, decision.outcome, ["delete"], null, null);
          await repository.remove(guild.id, resourceId).catch(() => false);
          return decision.outcome;
        }
        await signalDeletion(guild.id, record, decision.actorId);
        await escalateRefusedInRaid(deps.reportRaidActor, guild.id, decision, "protected-resource");
        await repository.markDeletedDuringRaid(guild.id, resourceId, new Date(now())).catch(() => false);
        return { kind: "raid-active", corrected: false, restored: false };
      }
      await repository.remove(guild.id, resourceId).catch(() => false);
      return blocked;
    }

    const decision = await authorize(guild, record, ["delete"]);
    if ("outcome" in decision) {
      await rememberApproved(guild, record, decision.outcome, ["delete"], null, null);
      await repository.remove(guild.id, resourceId).catch(() => false);
      return decision.outcome;
    }

    await signalDeletion(guild.id, record, decision.actorId);

    if (!decision.actorId) {
      await sanction(guild, decision, record, ["delete"], false, null);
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
      if (record.type === "category") await refillRecreatedCategory(guild, resourceId, recreatedId, deps);
    } else {
      deps.logger?.("WARN", "PROTECTED_RESOURCE", "Resursa protejata nu a putut fi recreata din snapshot", {
        guildId: guild.id,
        resourceId
      });
    }

    await sanction(guild, decision, record, ["delete"], Boolean(recreatedId), recreatedId);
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
