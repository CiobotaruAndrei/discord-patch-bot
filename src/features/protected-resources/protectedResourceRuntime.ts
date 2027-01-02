"use strict";

import { sameKnownId } from "../../shared/knownIds.js";
import { createFailureLog } from "../../shared/failureLog.js";
import type { RememberUnfinishedSanction } from "../moderation-guard/unfinishedSanctions.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createKeyedSerial } from "../../shared/keyedSerial.js";
import { decideChange, escalateRefusedInRaid, readGuardState, sanctionRefusedChange, type GuardSituationReader, type RefusedChange, type ReportRaidActor } from "../moderation-guard/guardedChangeReview.js";
import type { FoundAuthor } from "../../shared/changeAuthor.js";
import { memberOf } from "../../shared/unknownValues.js";
import { missedChangeNote } from "../change-review/missedChangeNote.js";
import { missedChangeSteps, withStepAccepted } from "./missedChangeSteps.js";
import type { ApprovedChange } from "../moderation-guard/permissionRequestRepository.js";
import { createProtectedResourceRepository } from "./protectedResourceRepository.js";
import { acceptActions, diffSnapshot, withUntrackedFields } from "../resource-state/resourceState.js";
import { withPermissionChange } from "../resource-state/permissionChange.js";
import { withRefusedUndone } from "./refusedChangeReversal.js";
import { ROLE_OVERWRITE, withRaidLockdown } from "./raidLockdownView.js";
import { describeChanges, renderIncident } from "./protectedResourceSanction.js";
import type { RememberUnfinishedRefill } from "../resource-state/unfinishedRefills.js";
import { refillRecreatedCategory, type CategoryRefill } from "../resource-state/recreatedCategory.js";
import { auditEventsFor } from "../resource-state/changeEvidence.js";
import { changeLimitedTo, type RememberPermittedChange } from "../anti-raid/permittedChanges.js";
import { RESOURCE_CHANGE_ACTIONS } from "../resource-state/resourceState.js";
import { correctsDuringRaid, describeRaidCorrection } from "../anti-raid/raidSurfaceEnforcement.js";

import type { ProtectedResourceModelLike } from "./protectedResourceRepository.js";
import type { ProtectedResourceRecord } from "./protectedResourceTypes.js";
import type { ProtectedResourceSnapshot, ResourceChangeAction } from "../resource-state/resourceState.js";
import type { SanctionServer } from "../moderation-guard/elevatedRoleSanction.js";
import { tr } from "../../shared/language/botLanguage.js";
import { errorMessage } from "../../shared/errors.js";

interface ProtectedResourceGuardGate extends GuardSituationReader {
  consumeResourceApproval: (
    guildId: string,
    requesterId: string,
    resourceId: string,
    actions: readonly ResourceChangeAction[],
    change: ApprovedChange
  ) => Promise<{ _id: string }[] | null>;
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
  reviewsMissedChange?: boolean;
  recreatedBefore?: (type: ProtectedResourceRecord["type"], name: string, deletedAt: number) => Promise<string[]>;
  findAuditActor: (resourceId: string, events: readonly number[], actions?: readonly ResourceChangeAction[], after?: ProtectedResourceSnapshot, before?: ProtectedResourceSnapshot | null) => Promise<FoundAuthor | null>;
  liveState?: (resourceId: string) => ProtectedResourceSnapshot | null;
  restoredState?: (resourceId: string) => ProtectedResourceSnapshot | null;
  hasChannel: (channelId: string) => boolean;
  hasRole: (roleId: string) => boolean;
  restoreChannel: (resourceId: string, snapshot: ProtectedResourceSnapshot) => Promise<boolean>;
  restoreRole: (resourceId: string, snapshot: ProtectedResourceSnapshot) => Promise<boolean>;
  recreateChannel: (snapshot: ProtectedResourceSnapshot) => Promise<string | null>;
  recreateRole: (snapshot: ProtectedResourceSnapshot) => Promise<RecreatedRole>;
}

export interface ProtectedResourceRuntimeDeps {
  ProtectedResourceModel: ProtectedResourceModelLike;
  guard: ProtectedResourceGuardGate;
  publish: (guildId: string, body: string) => Promise<unknown>;
  signalAntiRaid: (guildId: string, resourceId: string, change: { surface: "channel" | "role"; actorId: string | null; at: number }) => Promise<unknown>;
  reportRaidActor: ReportRaidActor;
  rememberPermitted: RememberPermittedChange;
  rememberRecreated: (guildId: string, previousId: string, nextId: string) => Promise<unknown>;
  logger: LoggerFunction;
  retrySanctionLater: RememberUnfinishedSanction;
  retryRefillLater: RememberUnfinishedRefill;
  now?: () => number;
}

export type EnforcementOutcome =
  | { kind: "not-protected" }
  | { kind: "guard-off" }
  | { kind: "guard-unavailable" }
  | { kind: "live-review-pending" }
  | { kind: "own-change" }
  | { kind: "raid-active"; corrected: boolean; restored: boolean }
  | { kind: "no-change" }
  | { kind: "position-shifted" }
  | { kind: "category-deleted" }
  | { kind: "allowed-owner" }
  | { kind: "allowed-approval"; requestId: string }
  | { kind: "actor-unknown"; actions: readonly ResourceChangeAction[]; restored: boolean; recreatedId: string | null }
  | { kind: "corrected"; actions: readonly ResourceChangeAction[]; restored: boolean; recreatedId: string | null };

const onlyRepositioned = (actions: readonly ResourceChangeAction[]): boolean => actions.length === 1 && actions[0] === "reposition";

function leftByDeletedCategory(
  guild: Pick<ProtectedResourceGuild, "hasChannel">,
  before: ProtectedResourceSnapshot,
  live: ProtectedResourceSnapshot,
  actions: readonly ResourceChangeAction[]
): boolean {
  return before.parentId !== null && live.parentId === null
    && actions.every(action => action === "move" || action === "reposition")
    && !guild.hasChannel(before.parentId);
}

function withExistingRoles(guild: Pick<ProtectedResourceGuild, "hasRole">, record: ProtectedResourceRecord): ProtectedResourceRecord {
  const overwrites = record.snapshot.overwrites.filter(({ id, type }) => type !== ROLE_OVERWRITE || guild.hasRole(id));
  return { ...record, snapshot: { ...record.snapshot, overwrites } };
}

function withExistingReferences(
  guild: Pick<ProtectedResourceGuild, "hasChannel" | "hasRole" | "reviewsMissedChange">,
  stored: ProtectedResourceRecord,
  before: ProtectedResourceSnapshot | null,
  live: ProtectedResourceSnapshot
): ProtectedResourceRecord {
  const record = withExistingRoles(guild, stored);
  const usable = (parentId: string | null): boolean => parentId === null || guild.hasChannel(parentId);
  if (usable(record.snapshot.parentId)) return record;
  const parentId = before && usable(before.parentId) ? before.parentId : live.parentId;
  return { ...record, snapshot: { ...record.snapshot, parentId: guild.reviewsMissedChange ? null : parentId } };
}

interface RefusedByAuthor extends RefusedChange {
  author: FoundAuthor | null;
}

function approvalActions(actions: readonly ResourceChangeAction[]): readonly ResourceChangeAction[] {
  if (actions.length === 0) return ["permissions"];
  return actions.includes("move") ? actions.filter(action => action !== "reposition") : actions;
}

function resourceActions(actions: readonly ResourceChangeAction[]): ResourceChangeAction[] {
  return actions.flatMap(action => {
    const known = memberOf(RESOURCE_CHANGE_ACTIONS, action);
    return known ? [known] : [];
  });
}

export function createProtectedResourceRuntime(deps: ProtectedResourceRuntimeDeps) {
  const failures = createFailureLog(deps.logger, "PROTECTED_RESOURCE");
  const repository = createProtectedResourceRepository(deps.ProtectedResourceModel);
  const now = deps.now ?? timeNow;
  const inOrder = createKeyedSerial();
  const liveReviews = new Map<string, number>();

  async function reviewLive(key: string, review: () => Promise<EnforcementOutcome>): Promise<EnforcementOutcome> {
    liveReviews.set(key, (liveReviews.get(key) ?? 0) + 1);
    try {
      return await inOrder(key, review);
    } finally {
      const left = (liveReviews.get(key) ?? 1) - 1;
      if (left > 0) liveReviews.set(key, left);
      else liveReviews.delete(key);
    }
  }

  async function readRecord(
    guildId: string,
    resourceId: string
  ): Promise<{ record: ProtectedResourceRecord | null; unreadable: boolean }> {
    try {
      return { record: await repository.read(guildId, resourceId), unreadable: false };
    } catch (error: unknown) {
      deps.logger("WARN", "PROTECTED_RESOURCE", "Nu s-a putut verifica daca resursa este protejata; modificarea nu a fost evaluata", {
        guildId,
        resourceId,
        error: errorMessage(error)
      });
      return { record: null, unreadable: true };
    }
  }

  async function gateOpen(guildId: string, resourceId: string): Promise<EnforcementOutcome | null> {
    const { mode } = await readGuardState(deps.guard, guildId, failures);
    if (mode === "unreadable") {
      deps.logger("ERROR", "PROTECTED_RESOURCE", "Setarile guard-ului nu au putut fi citite; modificarea resursei protejate nu a fost verificata", { guildId, resourceId });
      return { kind: "guard-unavailable" };
    }
    if (mode === "off") return { kind: "guard-off" };
    if (mode === "raid") return { kind: "raid-active", corrected: false, restored: false };
    return null;
  }

  async function authorize(
    guild: ProtectedResourceGuild,
    record: ProtectedResourceRecord,
    actions: readonly ResourceChangeAction[],
    after?: ProtectedResourceSnapshot,
    before?: ProtectedResourceSnapshot | null
  ): Promise<{ outcome: EnforcementOutcome; byBot: boolean } | RefusedByAuthor> {
    const changes = resourceActions(actions);
    const author = await guild
      .findAuditActor(record.resourceId, auditEventsFor(record.type, changes), changes, after, before)
      .catch((error: unknown) => {
        if (guild.reviewsMissedChange) throw error;
        return null;
      });
    const actorId = author?.executorId ?? null;
    const requested = approvalActions(actions);
    const decision = await decideChange(guild, actorId, async requesterId => {
      const change = { entryId: author?.entryId ?? null, madeAt: author?.madeAt ?? now() };
      const approvals = await deps.guard.consumeResourceApproval(guild.id, requesterId, record.resourceId, requested, change);
      return approvals?.length === requested.length ? approvals : null;
    }, failures.instead("consumeResourceApproval", null, guild.id));
    if (decision.kind === "trusted") return { outcome: { kind: "allowed-owner" }, byBot: sameKnownId(actorId, guild.selfBotId) };
    if (decision.kind === "approved") return { outcome: { kind: "allowed-approval", requestId: decision.approval.map(entry => entry._id).join(",") }, byBot: false };
    if (guild.reviewsMissedChange && !decision.approvalReadable) throw new Error("Aprobarile nu au putut fi citite.");
    return { ...decision, author };
  }

  async function sanction(
    guild: ProtectedResourceGuild,
    refusal: RefusedByAuthor,
    record: ProtectedResourceRecord,
    actions: readonly ResourceChangeAction[]
  ): Promise<(restored: boolean, recreatedId: string | null) => Promise<void>> {
    const { actorId, author } = refusal;
    if (guild.reviewsMissedChange && (author ? author.settled : record.ownerInterventionAt)) return () => Promise.resolve();
    const outcome = await sanctionRefusedChange(refusal, {
      guildId: guild.id,
      scope: "PROTECTED_RESOURCE",
      reason: tr`Protectie resurse: modificare neautorizata a unei resurse protejate`,
      logger: deps.logger,
      retryLater: deps.retrySanctionLater,
      server: guild
    });

    return async (restored, recreatedId) => {
      const storedId = recreatedId ?? record.resourceId;
      if (outcome.ownerInterventionRequired) {
        await repository.markOwnerInterventionRequired(guild.id, storedId, new Date(now())).catch(failures.instead("repository.markOwnerInterventionRequired", false, guild.id));
      } else {
        await repository.clearOwnerIntervention(guild.id, storedId).catch(failures.instead("repository.clearOwnerIntervention", false, guild.id));
      }

      await deps
        .publish(guild.id, [renderIncident({
          actorId,
          resourceLabel: `${record.type} \`${record.resourceId}\` (${record.snapshot.name || tr`fara nume salvat`})`,
          actions,
          restored,
          recreatedId,
          outcome
        }), ...missedChangeNote(guild.reviewsMissedChange && author ? author.madeAt : null)].join("\n"))
        .catch(failures.instead("publish", undefined, guild.id));
    };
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
    await deps.rememberPermitted(guild.id, {
      at: new Date(guild.eventTime ?? now()),
      kind: record.type === "role" ? "role" : "channel",
      resourceId: record.resourceId,
      before,
      after: before && after ? changeLimitedTo(actions, before, after) : null
    }).catch(failures.instead("rememberPermitted", undefined, guild.id));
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
      if (diffSnapshot(record.snapshot, kept).length > 0) await repository.changeSnapshot(guild.id, resourceId, record.snapshot, kept, new Date(now())).catch(failures.instead("repository.changeSnapshot", false, guild.id));
      return decision.outcome;
    }
    const current = guild.liveState?.(resourceId) ?? observed;
    const leftByBot = decision?.actorId === null ? guild.restoredState?.(resourceId) ?? null : null;
    if (leftByBot && diffSnapshot(leftByBot, current).every(action => action === "reposition")) return { kind: "raid-active", corrected: false, restored: false };

    const target = { ...(withUntrackedFields(expectedFor(current), current) ?? expectedFor(current)), position: current.position };
    const remaining = diffSnapshot(target, current);
    if (remaining.length === 0) {
      if (decision) await escalateRefusedInRaid(deps.reportRaidActor, guild.id, decision, "protected-resource", failures);
      return { kind: "raid-active", corrected: false, restored: false };
    }

    const restored = record.type === "role"
      ? await guild.restoreRole(resourceId, target).catch(failures.instead("guild.restoreRole", false, guild.id))
      : await guild.restoreChannel(resourceId, target).catch(failures.instead("guild.restoreChannel", false, guild.id));
    if (restored) await repository.markRestored(guild.id, resourceId, new Date(now())).catch(failures.instead("repository.markRestored", false, guild.id));

    if (!restored) {
      deps.logger("ERROR", "PROTECTED_RESOURCE", "Corectia in raid a esuat; snapshotul ramane neschimbat", {
        guildId: guild.id,
        resourceId,
        actions: [...actions]
      });
    }

    if (decision) await escalateRefusedInRaid(deps.reportRaidActor, guild.id, decision, "protected-resource", failures);

    await deps
      .publish(guild.id, [
        tr`Resursa protejata \`${resourceId}\` a fost modificata in timpul unui raid confirmat.`,
        tr`Modificari: ${describeChanges(actions)}`,
        describeRaidCorrection("protected-resource", "change"),
        restored ? "" : tr`Restaurarea NU a reusit; resursa ramane in planul de recovery.`
      ].filter(line => line.length > 0).join("\n"))
      .catch(failures.instead("publish", undefined, guild.id));

    return { kind: "raid-active", corrected: true, restored };
  }

  function handleResourceUpdate(
    guild: ProtectedResourceGuild,
    resourceId: string,
    live: ProtectedResourceSnapshot,
    before: ProtectedResourceSnapshot | null = null
  ): Promise<EnforcementOutcome> {
    return reviewLive(`${guild.id}:${resourceId}`, () => reviewUpdate(guild, resourceId, live, before));
  }

  function handleResourceDelete(guild: ProtectedResourceGuild, resourceId: string): Promise<EnforcementOutcome> {
    return reviewLive(`${guild.id}:${resourceId}`, () => reviewDelete(guild, resourceId));
  }

  function reviewMissedChanges(guild: ProtectedResourceGuild, listed: ProtectedResourceRecord): Promise<EnforcementOutcome> {
    const { resourceId } = listed;
    const key = `${guild.id}:${resourceId}`;
    return inOrder(key, async () => {
      const reviewed = new Set<string>();
      let last: EnforcementOutcome = { kind: "no-change" };
      for (;;) {
        if (liveReviews.has(key)) return { kind: "live-review-pending" };
        const { record, unreadable } = await readRecord(guild.id, resourceId);
        if (unreadable) return { kind: "guard-unavailable" };
        if (!record || record.deletedDuringRaidAt) return last;
        const live = guild.liveState?.(resourceId) ?? null;
        if (!live) return reviewDelete(guild, resourceId);
        const { snapshot } = withExistingReferences(guild, record, null, live);
        const step = missedChangeSteps(snapshot, live).find(({ about }) => !reviewed.has(about));
        if (!step) {
          if (reviewed.size === 0) await reviewUpdate(guild, resourceId, live, live);
          return last;
        }
        reviewed.add(step.about);
        last = await reviewUpdate(guild, resourceId, live, step.before);
        if (last.kind === "guard-unavailable") return last;
      }
    });
  }

  async function followPosition(guild: ProtectedResourceGuild, record: ProtectedResourceRecord, position: number | null): Promise<ProtectedResourceRecord> {
    const snapshot = { ...record.snapshot, position };
    await repository.changeSnapshot(guild.id, record.resourceId, record.snapshot, snapshot, new Date(now())).catch(failures.instead("repository.changeSnapshot", false, guild.id));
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
    const known = withExistingReferences(guild, stored, before, live);
    const shiftedEarlier = !guild.reviewsMissedChange && before !== null && position !== known.snapshot.position && before.position === position;
    const record = shiftedEarlier ? await followPosition(guild, known, position) : known;
    const followUntracked = async (): Promise<void> => {
      const followed = withUntrackedFields(record.snapshot, guild.liveState?.(resourceId) ?? live);
      if (followed) await repository.changeSnapshot(guild.id, resourceId, record.snapshot, followed, new Date(now())).catch(failures.instead("repository.changeSnapshot", false, guild.id));
    };

    const blocked = await gateOpen(guild.id, resourceId);
    if (blocked) {
      if (blocked.kind === "guard-unavailable" || (blocked.kind === "raid-active" && guild.reviewsMissedChange)) return blocked;
      if (blocked.kind !== "raid-active") {
        await repository.changeSnapshot(guild.id, resourceId, record.snapshot, live, new Date(now())).catch(failures.instead("repository.changeSnapshot", false, guild.id));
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
      if (guild.reviewsMissedChange && decision.byBot) return { kind: "own-change" };
      await rememberApproved(guild, record, decision.outcome, actions, before, live);
      const accepted = before
        ? withStepAccepted(record.snapshot, before, live, actions)
        : decision.outcome.kind === "allowed-approval" ? acceptActions(record.snapshot, live, actions) : live;
      await repository.changeSnapshot(guild.id, resourceId, record.snapshot, accepted, new Date(now())).catch(failures.instead("repository.changeSnapshot", false, guild.id));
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
      await (await sanction(guild, decision, record, actions))(false, null);
      return { kind: "actor-unknown", actions, restored: false, recreatedId: null };
    }

    const report = await sanction(guild, decision, record, actions);
    const current = guild.liveState?.(resourceId) ?? live;
    const target = guild.reviewsMissedChange && before ? before : withRefusedUndone(record.snapshot, live, current, actions);
    const restored = diffSnapshot(target, current).length === 0 || await (record.type === "role"
      ? guild.restoreRole(resourceId, target).catch(failures.instead("guild.restoreRole", false, guild.id))
      : guild.restoreChannel(resourceId, target).catch(failures.instead("guild.restoreChannel", false, guild.id)));
    if (restored) await repository.markRestored(guild.id, resourceId, new Date(now())).catch(failures.instead("repository.markRestored", false, guild.id));

    await report(restored, null);
    return { kind: "corrected", actions, restored, recreatedId: null };
  }

  async function recreatedBeforeStopping(guild: ProtectedResourceGuild, record: ProtectedResourceRecord, author: FoundAuthor | null): Promise<string | null> {
    if (!guild.recreatedBefore || !author) return null;
    for (const candidate of await guild.recreatedBefore(record.type, record.snapshot.name, author.madeAt)) {
      const known = await repository.read(guild.id, candidate);
      if (known && known.recreatedFromId !== record.resourceId) continue;
      await (record.type === "role" ? guild.restoreRole(candidate, record.snapshot) : guild.restoreChannel(candidate, record.snapshot)).catch(failures.instead("restoreSnapshot", false, guild.id));
      return candidate;
    }
    return null;
  }

  async function signalDeletion(guild: ProtectedResourceGuild, record: ProtectedResourceRecord, actorId: string | null): Promise<void> {
    const surface = record.type === "role" ? "role" : "channel";
    await deps.signalAntiRaid(guild.id, record.resourceId, { surface, actorId, at: guild.eventTime ?? now() }).catch(failures.instead("signalAntiRaid", undefined, guild.id));
  }

  async function reviewDelete(guild: ProtectedResourceGuild, resourceId: string): Promise<EnforcementOutcome> {
    const { record, unreadable } = await readRecord(guild.id, resourceId);
    if (unreadable) return { kind: "guard-unavailable" };
    if (!record) return { kind: "not-protected" };

    const blocked = await gateOpen(guild.id, resourceId);
    if (blocked) {
      if (blocked.kind === "guard-unavailable" || (blocked.kind === "raid-active" && guild.reviewsMissedChange)) return blocked;
      if (blocked.kind === "raid-active") {
        const decision = await authorize(guild, record, ["delete"]);
        if ("outcome" in decision) {
          await rememberApproved(guild, record, decision.outcome, ["delete"], null, null);
          await repository.remove(guild.id, resourceId).catch(failures.instead("repository.remove", false, guild.id));
          return decision.outcome;
        }
        await signalDeletion(guild, record, decision.actorId);
        await escalateRefusedInRaid(deps.reportRaidActor, guild.id, decision, "protected-resource", failures);
        await repository.markDeletedDuringRaid(guild.id, resourceId, new Date(now())).catch(failures.instead("repository.markDeletedDuringRaid", false, guild.id));
        return { kind: "raid-active", corrected: false, restored: false };
      }
      await repository.remove(guild.id, resourceId).catch(failures.instead("repository.remove", false, guild.id));
      return blocked;
    }

    const decision = await authorize(guild, record, ["delete"]);
    if ("outcome" in decision) {
      await rememberApproved(guild, record, decision.outcome, ["delete"], null, null);
      await repository.remove(guild.id, resourceId).catch(failures.instead("repository.remove", false, guild.id));
      return decision.outcome;
    }

    if (!guild.reviewsMissedChange) await signalDeletion(guild, record, decision.actorId);

    if (!decision.actorId) {
      await (await sanction(guild, decision, record, ["delete"]))(false, null);
      return { kind: "actor-unknown", actions: ["delete"], restored: false, recreatedId: null };
    }

    const report = await sanction(guild, decision, record, ["delete"]);
    const alreadyRecreated = await recreatedBeforeStopping(guild, record, decision.author);
    const recreatedRole = record.type === "role" && !alreadyRecreated ? await guild.recreateRole(record.snapshot).catch(failures.instead("guild.recreateRole", null, guild.id)) : null;
    const recreatedId = alreadyRecreated ?? (record.type === "role"
      ? recreatedRole?.roleId ?? null
      : await guild.recreateChannel(record.snapshot).catch(failures.instead("guild.recreateChannel", null, guild.id)));
    let stillProtected = true;
    if (recreatedId) {
      stillProtected = await repository.rebind(guild.id, resourceId, recreatedId, new Date(now())).then(rebound => rebound !== null, failures.instead("repository.rebind", false, guild.id));
      await deps.rememberRecreated(guild.id, resourceId, recreatedId).catch(failures.instead("rememberRecreated", undefined, guild.id));
      if (record.type === "category") await refillRecreatedCategory(guild, resourceId, recreatedId, deps);
    } else {
      deps.logger("WARN", "PROTECTED_RESOURCE", "Resursa protejata nu a putut fi recreata din snapshot", {
        guildId: guild.id,
        resourceId
      });
    }

    await report(Boolean(recreatedId), recreatedId);
    if (recreatedId && recreatedRole?.positioned === false) {
      await deps.publish(guild.id, tr`Rolul recreat \`${recreatedId}\` nu a putut fi mutat la locul lui (probabil era peste rolul botului). Muta-l manual.`).catch(failures.instead("publish", undefined, guild.id));
    }
    if (recreatedId && !stillProtected) {
      await deps.publish(guild.id, tr`Resursa recreata \`${recreatedId}\` NU mai este protejata: baza de date nu a salvat ID-ul nou. Scoate \`${resourceId}\` cu \`/protected-resource action:remove\` si adauga ID-ul nou.`).catch(failures.instead("publish", undefined, guild.id));
    }
    return { kind: "corrected", actions: ["delete"], restored: Boolean(recreatedId), recreatedId };
  }

  return { handleResourceUpdate, handleResourceDelete, reviewMissedChanges };
}

export type ProtectedResourceRuntime = ReturnType<typeof createProtectedResourceRuntime>;
