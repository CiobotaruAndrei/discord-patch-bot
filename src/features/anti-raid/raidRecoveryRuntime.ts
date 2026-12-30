"use strict";

import { createFailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createRaidSnapshotRepository } from "./raidSnapshotRepository.js";
import { memberOf } from "../../shared/unknownValues.js";
import {
  describeRecovery, liveReplacements, withAbandonedReplacements, planRecovery, recoveryComplete, remapChannelId, remapOverwrites, SNAPSHOT_PROTECTION_KEYS,
  UNREADABLE_STATE_DETAIL, unreadableRecoveryKinds, withManualLocks
} from "./raidSnapshotTypes.js";

import { withPermittedChanges, type PermittedChange } from "./permittedChanges.js";
import type { RaidSnapshotModelLike } from "./raidSnapshotRepository.js";
import { findUnrecordedRecreation, type RecreatedKind } from "./unrecordedRecreation.js";
import { withUnrecordedCreations } from "./unrecordedCreation.js";
import { baselineId, chooseIncidentSnapshot, describeBaselineChoice } from "./raidBaselineSnapshot.js";
import type {
  CurrentServerState,
  RecoveryOperationKind,
  RoleRecreation,
  RecoveryScope,
  ResourceRemap,
  RoleRemap,
  RaidSnapshot,
  RecoveryOperation,
  SnapshotChannel,
  SnapshotInvite,
  SnapshotProtections,
  SnapshotRole,
  SnapshotWebhook
} from "./raidSnapshotTypes.js";
import { tr } from "../../shared/language/botLanguage.js";

export interface RecoveryGuildPort {
  id: string;
  captureSnapshot(previous?: RaidSnapshot | null): Promise<RaidSnapshot>;
  readCurrentState(): Promise<CurrentServerState>;
  recreateChannel(channel: SnapshotChannel): Promise<string | null>;
  recreateRole(role: SnapshotRole): Promise<RoleRecreation>;
  createdByBot(kind: RecreatedKind, resourceId: string, since: Date): Promise<boolean | null>;
  createdByParticipant(kind: "channel" | "role", resourceId: string, since: Date, participantIds: readonly string[]): Promise<boolean>;
  restoreOrder(kind: "channel" | "role", orderedIds: readonly string[]): Promise<boolean>;
  restoreRolePosition(roleId: string, position: number): Promise<boolean>;
  recreateWebhook(webhook: SnapshotWebhook): Promise<string | null>;
  restoreChannel(channel: SnapshotChannel): Promise<boolean>;
  restoreRole(role: SnapshotRole): Promise<boolean>;
  removeExtraResource(kind: "channel" | "role" | "webhook", resourceId: string): Promise<boolean>;
  restoreInvite(invite: SnapshotInvite): Promise<string | null>;
  restoreProtection(field: keyof SnapshotProtections, enabled: boolean): Promise<boolean>;
  publish(body: string): Promise<unknown>;
}

interface RaidRecoveryDeps {
  RaidSnapshotModel: RaidSnapshotModelLike;
  readIncidentScope?: (incidentId: string) => Promise<RecoveryScope>;
  onResourceRecreated?: (guildId: string, previousResourceId: string, nextResourceId: string) => Promise<unknown>;
  logger?: LoggerFunction;
  now?: () => number;
}

export type CaptureOutcome =
  | { kind: "captured"; source: "frozen-baseline" | "live-capture"; note: string; channels: number; roles: number; webhooks: number; invites: number }
  | { kind: "already-captured" }
  | { kind: "capture-failed"; error: unknown };

export type RecoveryOutcome =
  | { kind: "no-snapshot" }
  | { kind: "unavailable" }
  | { kind: "nothing-to-restore" }
  | { kind: "restored"; operations: readonly RecoveryOperation[]; complete: boolean };

const MAX_ATTEMPTS = 30;

const REMOVED_KINDS: Partial<Record<RecoveryOperationKind, "channel" | "role" | "webhook">> = {
  "remove-extra-channel": "channel", "remove-extra-role": "role", "remove-extra-webhook": "webhook"
};

function byListPosition(left: { id: string; position: number }, right: { id: string; position: number }): number {
  return left.position - right.position || left.id.length - right.id.length || (left.id < right.id ? -1 : 1);
}

function neededBy({ kind, resourceId }: RecoveryOperation, snapshot: RaidSnapshot): readonly (string | null)[] {
  if (kind === "recreate-channel" || kind === "restore-channel") {
    const channel = snapshot.channels.find(entry => entry.channelId === resourceId);
    return channel ? [channel.parentId, ...channel.overwrites.map(entry => entry.id)] : [];
  }
  if (kind === "recreate-webhook") return snapshot.webhooks.filter(entry => entry.webhookId === resourceId).map(entry => entry.channelId);
  if (kind === "restore-invite") return snapshot.invites.filter(entry => entry.code === resourceId).map(entry => entry.channelId);
  return [];
}

const RECREATED_WITH_REMAP: ReadonlySet<RecoveryOperationKind> = new Set<RecoveryOperationKind>(["recreate-role", "recreate-channel", "recreate-webhook"]);

const SHAPES_ORDER: ReadonlySet<RecoveryOperationKind> = new Set<RecoveryOperationKind>([
  "recreate-role", "recreate-channel", "restore-role", "restore-channel", "remove-extra-channel", "remove-extra-role"
]);

export function createRaidRecoveryRuntime(deps: RaidRecoveryDeps) {
  const failures = createFailureLog(deps.logger, "RAID_RECOVERY");
  const snapshots = createRaidSnapshotRepository(deps.RaidSnapshotModel);
  const now = deps.now ?? timeNow;

  async function refreshBaseline(guild: RecoveryGuildPort): Promise<boolean> {
    const lookup = await snapshots.readBaseline(guild.id).then(found => ({ found })).catch(failures.instead("snapshots.readBaseline", null, guild.id));
    if (!lookup) return false;
    const baseline = lookup.found;
    if (baseline?.frozenAt) return false;
    const capturedAt = new Date(now());
    const snapshot = await guild.captureSnapshot(baseline?.snapshot ?? null).catch(failures.instead("guild.captureSnapshot", null, guild.id));
    if (!snapshot) return false;
    const written = await snapshots.writeBaseline(guild.id, { ...snapshot, capturedAt }).catch(failures.instead("snapshots.writeBaseline", false, guild.id));
    if (written) await snapshots.forgetPermittedChanges(guild.id, capturedAt).catch(failures.instead("snapshots.forgetPermittedChanges", undefined, guild.id));
    return written;
  }

  async function freezeBaseline(guildId: string): Promise<boolean> {
    return snapshots.freezeBaseline(guildId, new Date(now())).catch(failures.instead("snapshots.freezeBaseline", false, guildId));
  }

  async function releaseBaseline(guildId: string, frozenBefore?: Date): Promise<boolean> {
    return snapshots.thawBaseline(guildId, frozenBefore).catch(failures.instead("snapshots.thawBaseline", false, guildId));
  }

  async function captureBeforeContainment(
    guild: RecoveryGuildPort,
    incidentId: string,
    incidentStartedAt: Date = new Date(now())
  ): Promise<CaptureOutcome> {
    const existing = await snapshots.read(incidentId).catch(failures.instead("snapshots.read", null, guild.id));
    if (existing) return { kind: "already-captured" };

    try {
      const baseline = await snapshots.readBaseline(guild.id).catch(failures.instead("snapshots.readBaseline", null, guild.id));
      const choice = chooseIncidentSnapshot(baseline, incidentStartedAt, now());
      if (choice.kind === "live-capture") {
        deps.logger?.("WARN", "RAID_RECOVERY", "Recovery porneste de la starea curenta, nu de la un baseline curat", {
          guildId: guild.id,
          incidentId,
          motiv: choice.reason
        });
      }

      const snapshot = choice.kind === "frozen-baseline" ? choice.snapshot : await guild.captureSnapshot();
      const stored = await snapshots.capture(incidentId, guild.id, { ...snapshot, capturedAt: snapshot.capturedAt });
      if (!stored) return { kind: "already-captured" };
      return {
        kind: "captured",
        source: choice.kind,
        note: describeBaselineChoice(choice),
        channels: snapshot.channels.length,
        roles: snapshot.roles.length,
        webhooks: snapshot.webhooks.length,
        invites: snapshot.invites.length
      };
    } catch (error: unknown) {
      deps.logger?.("ERROR", "RAID_RECOVERY", "Snapshotul serverului nu a putut fi capturat", {
        guildId: guild.id,
        incidentId,
        error: error instanceof Error ? error.message : String(error)
      });
      return { kind: "capture-failed", error };
    }
  }

  async function rememberPermitted(guildId: string, change: PermittedChange): Promise<void> {
    await snapshots.rememberPermittedChange(guildId, change, new Date(now())).catch((error: unknown) => {
      deps.logger?.("WARN", "RAID_RECOVERY", "O schimbare permisa nu a putut fi retinuta; un raid ar putea-o anula la refacere", {
        guildId,
        resourceId: change.resourceId,
        error: error instanceof Error ? error.message : String(error)
      });
    });
  }

  async function rememberRecreated(guildId: string, previousId: string, nextId: string): Promise<boolean> {
    return snapshots.rememberRemap(baselineId(guildId), { previousId, nextId }).catch(failures.instead("snapshots.rememberRemap", false, guildId));
  }

  async function adoptReplacement(
    guild: RecoveryGuildPort,
    snapshot: RaidSnapshot,
    operation: RecoveryOperation,
    nextId: string,
    remaps: readonly RoleRemap[],
    recreated: readonly ResourceRemap[],
    adopted: string
  ): Promise<{ status: RecoveryOperation["status"]; detail: string | null }> {
    const role = operation.kind === "recreate-role" ? snapshot.roles.find(entry => entry.roleId === operation.resourceId) : undefined;
    const channel = operation.kind === "recreate-channel" ? snapshot.channels.find(entry => entry.channelId === operation.resourceId) : undefined;
    const aligned = role
      ? await guild.restoreRole({ ...role, roleId: nextId })
      : channel
        ? await guild.restoreChannel({
          ...channel,
          channelId: nextId,
          parentId: remapChannelId(channel.parentId, recreated),
          overwrites: remapOverwrites(channel.overwrites, remaps)
        })
        : true;
    return aligned
      ? { status: "done", detail: adopted }
      : { status: "owner-intervention-required", detail: tr`recreat ca ${nextId}, dar nu a putut fi readus la starea din snapshot` };
  }

  async function pendingPosition(incidentId: string, roleId: string, role: SnapshotRole): Promise<boolean> {
    return snapshots.appendOperation(incidentId, {
      kind: "restore-position",
      resourceId: roleId,
      label: role.roleId,
      status: "pending",
      attempts: 0,
      detail: tr`pozitia ${role.position} nu a putut fi aplicata la recreare`
    }).catch(failures.instead("snapshots.appendOperation", false));
  }

  async function applyOperation(
    guild: RecoveryGuildPort,
    incidentId: string,
    snapshot: RaidSnapshot,
    operation: RecoveryOperation,
    remaps: RoleRemap[],
    recreated: Array<{ previousId: string; nextId: string }>
  ): Promise<{ status: RecoveryOperation["status"]; detail: string | null }> {
    if (operation.kind === "recreate-role") {
      const role = snapshot.roles.find(entry => entry.roleId === operation.resourceId);
      if (!role) return { status: "skipped", detail: tr`rolul nu mai este in snapshot` };
      const created = await guild.recreateRole(role);
      if (!created.roleId) return { status: "owner-intervention-required", detail: tr`rolul nu a putut fi recreat` };

      remaps.push({ previousRoleId: role.roleId, nextRoleId: created.roleId });
      recreated.push({ previousId: role.roleId, nextId: created.roleId });

      if (created.positioned) return { status: "done", detail: tr`recreat cu ID nou ${created.roleId}` };

      const tracked = await pendingPosition(incidentId, created.roleId, role);
      if (!tracked) {
        return {
          status: "owner-intervention-required",
          detail: tr`recreat ca ${created.roleId}, dar pozitia ${role.position} nu a fost aplicata si nici nu a putut fi `
            + tr`inregistrata pentru reincercare; muta rolul manual`
        };
      }
      return {
        status: "done",
        detail: tr`recreat cu ID nou ${created.roleId}; pozitia ${role.position} a ramas de restaurat`
      };
    }

    if (operation.kind === "restore-position") {
      const role = snapshot.roles.find(entry => entry.roleId === operation.label);
      if (!role) return { status: "skipped", detail: tr`rolul nu mai este in snapshot` };
      const moved = await guild.restoreRolePosition(operation.resourceId, role.position);
      return moved
        ? { status: "done", detail: tr`pozitia ${role.position} a fost restaurata` }
        : { status: "owner-intervention-required", detail: tr`rolul nu poate fi mutat la pozitia ${role.position}` };
    }

    if (operation.kind === "restore-order") {
      const saved = operation.resourceId === "role"
        ? snapshot.roles.map(role => ({ id: role.roleId, position: role.position }))
        : snapshot.channels.map(channel => ({ id: channel.channelId, position: channel.position ?? 0 }));
      const savedIds = saved.sort(byListPosition).map(item => item.id);
      const ordered = await guild.restoreOrder(operation.resourceId === "role" ? "role" : "channel", savedIds.flatMap(id => remapChannelId(id, recreated) ?? []));
      return ordered
        ? { status: "done", detail: tr`ordinea din snapshot a fost refacuta` }
        : { status: "owner-intervention-required", detail: tr`ordinea din snapshot nu a putut fi refacuta; muta manual ce a ramas deplasat` };
    }

    if (operation.kind === "recreate-channel") {
      const stored = snapshot.channels.find(entry => entry.channelId === operation.resourceId);
      if (!stored) return { status: "skipped", detail: tr`canalul nu mai este in snapshot` };
      const channel = {
        ...stored,
        parentId: remapChannelId(stored.parentId, recreated),
        overwrites: remapOverwrites(stored.overwrites, remaps)
      };
      const created = await guild.recreateChannel(channel);
      if (created) recreated.push({ previousId: channel.channelId, nextId: created });
      return created
        ? { status: "done", detail: tr`recreat cu ID nou ${created}` }
        : { status: "owner-intervention-required", detail: tr`canalul nu a putut fi recreat` };
    }

    if (operation.kind === "restore-role") {
      const role = snapshot.roles.find(entry => entry.roleId === operation.resourceId);
      if (!role) return { status: "skipped", detail: tr`rolul nu mai este in snapshot` };
      const restored = await guild.restoreRole(role);
      return restored
        ? { status: "done", detail: tr`proprietatile alterate au fost readuse la valorile din snapshot` }
        : { status: "owner-intervention-required", detail: tr`rolul nu a putut fi readus la starea din snapshot` };
    }

    if (operation.kind === "restore-channel") {
      const stored = snapshot.channels.find(entry => entry.channelId === operation.resourceId);
      if (!stored) return { status: "skipped", detail: tr`canalul nu mai este in snapshot` };
      const channel = {
        ...stored,
        parentId: remapChannelId(stored.parentId, recreated),
        overwrites: remapOverwrites(stored.overwrites, remaps)
      };
      const restored = await guild.restoreChannel(channel);
      return restored
        ? { status: "done", detail: tr`proprietatile alterate au fost readuse la valorile din snapshot` }
        : { status: "owner-intervention-required", detail: tr`canalul nu a putut fi readus la starea din snapshot` };
    }

    const extraKind = REMOVED_KINDS[operation.kind];
    if (extraKind) {
      const removed = await guild.removeExtraResource(extraKind, operation.resourceId);
      return removed
        ? { status: "done", detail: tr`resursa creata in incident a fost eliminata` }
        : { status: "owner-intervention-required", detail: tr`resursa creata in incident nu a putut fi eliminata` };
    }

    if (operation.kind === "recreate-webhook") {
      const webhook = snapshot.webhooks.find(entry => entry.webhookId === operation.resourceId);
      if (!webhook) return { status: "skipped", detail: tr`webhook-ul nu mai este in snapshot` };
      const channelId = remapChannelId(webhook.channelId, recreated);
      if (!channelId) return { status: "skipped", detail: tr`webhook-ul nu mai are canal in snapshot` };
      const created = await guild.recreateWebhook({ ...webhook, channelId });
      const moved = channelId !== webhook.channelId ? tr` in canalul recreat ${channelId}` : "";
      return created
        ? {
          status: "done",
          detail: tr`recreat ca ${created}${moved}; URL-ul nou se ia din Server Settings > Integrations, `
            + tr`fiindca e o credentiala si nu se salveaza in incident`
        }
        : { status: "owner-intervention-required", detail: tr`webhook-ul nu a putut fi recreat` };
    }

    if (operation.kind === "restore-invite") {
      const invite = snapshot.invites.find(entry => entry.code === operation.resourceId);
      if (!invite) return { status: "skipped", detail: tr`invitatia nu mai este in snapshot` };
      const inviteChannelId = remapChannelId(invite.channelId, recreated);
      if (!inviteChannelId) return { status: "skipped", detail: tr`invitatia nu mai are canal in snapshot` };
      const created = await guild.restoreInvite({ ...invite, channelId: inviteChannelId });
      const inviteMoved = inviteChannelId !== invite.channelId ? tr` in canalul recreat ${inviteChannelId}` : "";
      return created
        ? { status: "done", detail: tr`invitatie noua ${created}${inviteMoved}; codul vechi nu poate fi reatribuit` }
        : { status: "owner-intervention-required", detail: tr`invitatia nu a putut fi recreata` };
    }

    const field = memberOf(SNAPSHOT_PROTECTION_KEYS, operation.resourceId);
    if (field === null) return { status: "skipped", detail: tr`protectia nu mai exista` };
    const expected = snapshot.protections[field];
    if (expected === undefined) return { status: "skipped", detail: tr`protectia nu mai exista` };
    const restored = await guild.restoreProtection(field, expected);
    return restored
      ? { status: "done", detail: tr`readusa la ${expected ? tr`pornita` : tr`oprita`}` }
      : { status: "owner-intervention-required", detail: tr`protectia nu a putut fi readusa` };
  }

  async function relink(guildId: string, recreated: readonly ResourceRemap[]): Promise<string[]> {
    const unlinked: string[] = [];
    for (const entry of recreated) {
      await deps.onResourceRecreated?.(guildId, entry.previousId, entry.nextId).catch((error: unknown) => {
        unlinked.push(entry.nextId);
        failures.note("onResourceRecreated", error, guildId);
      });
    }
    return unlinked;
  }

  async function restore(guild: RecoveryGuildPort, incidentId: string): Promise<RecoveryOutcome> {
    const lookup = await snapshots.read(incidentId).then(found => ({ found })).catch(failures.instead("snapshots.read", null, guild.id));
    if (!lookup) return { kind: "unavailable" };
    const record = lookup.found;
    if (!record) return { kind: "no-snapshot" };

    const current = await guild.readCurrentState().catch(failures.instead("guild.readCurrentState", null, guild.id));
    if (!current) return { kind: "unavailable" };

    const [baseline, permitted] = await Promise.all([
      snapshots.readBaseline(guild.id).then(found => ({ found })).catch(failures.instead("snapshots.readBaseline", null, guild.id)),
      snapshots.readPermittedChanges(guild.id).catch(failures.instead("snapshots.readPermittedChanges", null, guild.id))
    ]);
    if (!baseline || !permitted) return { kind: "unavailable" };
    const known = [...(baseline.found?.remaps ?? []), ...record.remaps];
    const existing = new Set([...current.channelIds, ...current.roleIds, ...(current.webhookIds ?? [])]);
    const persisted = liveReplacements(known, existing);
    if (record.operations.length > 0 && !record.operations.some(operation => operation.status === "pending")) {
      const unlinked = await relink(guild.id, withAbandonedReplacements(persisted, known, existing));
      return { kind: "restored", operations: record.operations, complete: recoveryComplete(record.operations) && unlinked.length === 0 };
    }

    const wanted = withPermittedChanges(record.snapshot, permitted, known);
    const expected = withManualLocks(wanted, current.lockedChannelIds ?? [], guild.id);

    const ownRemaps = new Map(record.remaps.map(entry => [entry.previousId, entry.nextId]));
    const remaps: RoleRemap[] = persisted.map(entry => ({ previousRoleId: entry.previousId, nextRoleId: entry.nextId }));
    const recreated: ResourceRemap[] = [...persisted];

    let planned: readonly RecoveryOperation[] = record.operations;
    if (planned.length === 0) {
      const scope = deps.readIncidentScope ? await deps.readIncidentScope(incidentId).catch(failures.instead("readIncidentScope", null, guild.id)) : {};
      if (!scope) return { kind: "unavailable" };
      const created = await withUnrecordedCreations(scope, expected, current, known, guild.createdByParticipant).catch(failures.instead("withUnrecordedCreations", null, guild.id));
      if (!created) return { kind: "unavailable" };
      planned = planRecovery(expected, current, created);
      if (planned.length === 0) return { kind: "nothing-to-restore" };
      if (!await snapshots.savePlan(incidentId, planned).catch(failures.instead("snapshots.savePlan", false, guild.id))) return { kind: "unavailable" };
    }

    const live: Partial<Record<RecoveryOperationKind, Set<string>>> = {
      "recreate-channel": new Set(current.channelIds),
      "recreate-role": new Set(current.roleIds),
      "recreate-webhook": new Set(current.webhookIds ?? []),
      "restore-invite": new Set(current.inviteCodes ?? []),
      "restore-protection": new Set(SNAPSHOT_PROTECTION_KEYS.filter(key => current.protections?.[key]))
    };
    const unreadable = unreadableRecoveryKinds(current);

    const missing = new Set<string | null>();
    let structureUnfinished = false;
    for (const operation of planned) {
      if (operation.status !== "pending") continue;
      const waits = operation.kind === "restore-order" ? structureUnfinished : neededBy(operation, expected).some(id => missing.has(id));
      if (waits) {
        if (RECREATED_WITH_REMAP.has(operation.kind)) missing.add(operation.resourceId);
        structureUnfinished ||= SHAPES_ORDER.has(operation.kind);
        continue;
      }

      const liveSet = live[operation.kind];
      const alreadyThere = liveSet !== undefined && liveSet.has(operation.resourceId);
      if (alreadyThere) {
        await snapshots.markOperation(incidentId, operation.kind, operation.resourceId, "skipped", tr`resursa exista deja`).catch(failures.instead("snapshots.markOperation", false, guild.id));
        continue;
      }
      if (REMOVED_KINDS[operation.kind] && !unreadable.has(operation.kind) && !existing.has(operation.resourceId)) {
        await snapshots.markOperation(incidentId, operation.kind, operation.resourceId, "skipped", tr`resursa nu mai exista`).catch(failures.instead("snapshots.markOperation", false, guild.id));
        continue;
      }
      const earlier = persisted.find(entry => entry.previousId === operation.resourceId);
      const replaced = earlier !== undefined && RECREATED_WITH_REMAP.has(operation.kind);
      if (replaced && ownRemaps.get(earlier.previousId) === earlier.nextId) {
        await snapshots
          .markOperation(incidentId, operation.kind, operation.resourceId, "done", tr`recreat anterior cu ID nou ${earlier.nextId}`)
          .catch(failures.instead("snapshots.markOperation", false, guild.id));
        continue;
      }
      if (operation.attempts >= MAX_ATTEMPTS) {
        await snapshots
          .markOperation(incidentId, operation.kind, operation.resourceId, "owner-intervention-required", tr`esuat de ${operation.attempts} ori`)
          .catch(failures.instead("snapshots.markOperation", false, guild.id));
        continue;
      }
      if (unreadable.has(operation.kind)) {
        await snapshots.markOperation(incidentId, operation.kind, operation.resourceId, "pending", UNREADABLE_STATE_DETAIL).catch(failures.instead("snapshots.markOperation", false, guild.id));
        continue;
      }

      const before = recreated.length;
      const { id: unrecorded, uncertain } = replaced
        ? { id: null, uncertain: false }
        : await findUnrecordedRecreation(operation, expected, current, recreated, guild.createdByBot);
      if (uncertain) {
        missing.add(operation.resourceId);
        structureUnfinished ||= SHAPES_ORDER.has(operation.kind);
        await snapshots.markOperation(incidentId, operation.kind, operation.resourceId, "pending", tr`autorul resursei cu acelasi nume nu a putut fi verificat in Audit Log`).catch(failures.instead("snapshots.markOperation", false, guild.id));
        continue;
      }
      if (unrecorded) {
        recreated.push({ previousId: operation.resourceId, nextId: unrecorded });
        if (operation.kind === "recreate-role") remaps.push({ previousRoleId: operation.resourceId, nextRoleId: unrecorded });
      } else if (!replaced && RECREATED_WITH_REMAP.has(operation.kind)) {
        const noted = await snapshots.markStarted(incidentId, operation.kind, operation.resourceId, new Date(now())).catch(failures.instead("snapshots.markStarted", false, guild.id));
        if (!noted) {
          missing.add(operation.resourceId);
          structureUnfinished ||= SHAPES_ORDER.has(operation.kind);
          continue;
        }
      }
      const applied = replaced
        ? adoptReplacement(guild, expected, operation, earlier.nextId, remaps, recreated, tr`recreat de moderation-guard cu ID nou ${earlier.nextId}`)
        : unrecorded
        ? adoptReplacement(guild, expected, operation, unrecorded, remaps, recreated, tr`recreat anterior cu ID nou ${unrecorded}`)
        : applyOperation(guild, incidentId, expected, operation, remaps, recreated);
      const result = await applied.catch(failures.instead("applied", {
        status: "pending" as const,
        detail: tr`eroare la aplicare`
      }, guild.id));
      let remembered = true;
      for (const remap of recreated.slice(before)) {
        remembered = await snapshots.rememberRemap(incidentId, remap).catch(failures.instead("snapshots.rememberRemap", false, guild.id)) && remembered;
      }
      if (!remembered) {
        structureUnfinished ||= SHAPES_ORDER.has(operation.kind);
        continue;
      }
      if (result.status === "pending" && RECREATED_WITH_REMAP.has(operation.kind) && recreated.length === before) missing.add(operation.resourceId);
      const marked = await snapshots.markOperation(incidentId, operation.kind, operation.resourceId, result.status, result.detail).catch(failures.instead("snapshots.markOperation", false, guild.id));
      if (!marked || result.status === "pending") structureUnfinished ||= SHAPES_ORDER.has(operation.kind);
    }

    const unlinked = await relink(guild.id, withAbandonedReplacements(recreated, known, existing));
    if (unlinked.length > 0) {
      await guild.publish(tr`Protectia resurselor nu a putut fi mutata pe ID-urile noi: ${unlinked.slice(0, 20).join(", ")}${unlinked.length > 20 ? tr` si inca ${unlinked.length - 20}` : ""}. Verifica-le cu \`/protected-resource action:list\`.`).catch(failures.instead("guild.publish", undefined, guild.id));
    }

    const after = await snapshots.read(incidentId).catch(failures.instead("snapshots.read", null, guild.id));
    const operations = after?.operations ?? planned;
    const complete = recoveryComplete(operations) && unlinked.length === 0;

    await guild.publish(`Anti-raid ${incidentId}: ${describeRecovery(operations)}`).catch(failures.instead("guild.publish", undefined, guild.id));

    return { kind: "restored", operations, complete };
  }

  return { refreshBaseline, freezeBaseline, releaseBaseline, captureBeforeContainment, rememberRecreated, rememberPermitted, restore };
}
