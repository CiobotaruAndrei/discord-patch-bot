"use strict";

import { createRaidSnapshotRepository } from "./raidSnapshotRepository.js";
import { memberOf } from "../../../shared/unknownValues.js";
import {
  describeRecovery, liveReplacements, planRecovery, recoveryComplete, remapChannelId, remapOverwrites, SNAPSHOT_PROTECTION_KEYS,
  UNREADABLE_STATE_DETAIL, unreadableRecoveryKinds, withManualLocks
} from "./raidSnapshotTypes.js";

import type { RaidSnapshotModelLike } from "./raidSnapshotRepository.js";
import { baselineId, chooseIncidentSnapshot, describeBaselineChoice, needsRefresh } from "./raidBaselineSnapshot.js";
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
import type { LogLevel } from "../../../shared/logging.js";
import { tr } from "../../../shared/language/botLanguage.js";

export interface RecoveryGuildPort {
  id: string;
  captureSnapshot(previous?: RaidSnapshot | null): Promise<RaidSnapshot>;
  readCurrentState(): Promise<CurrentServerState>;
  recreateChannel(channel: SnapshotChannel): Promise<string | null>;
  recreateRole(role: SnapshotRole): Promise<RoleRecreation>;
  restoreRolePosition(roleId: string, position: number): Promise<boolean>;
  recreateWebhook(webhook: SnapshotWebhook): Promise<string | null>;
  restoreChannel(channel: SnapshotChannel): Promise<boolean>;
  restoreRole(role: SnapshotRole): Promise<boolean>;
  removeExtraResource(kind: "channel" | "role", resourceId: string): Promise<boolean>;
  restoreInvite(invite: SnapshotInvite): Promise<string | null>;
  restoreProtection(field: keyof SnapshotProtections, enabled: boolean): Promise<boolean>;
  publish(body: string): Promise<unknown>;
}

interface RaidRecoveryDeps {
  RaidSnapshotModel: RaidSnapshotModelLike;
  readIncidentScope?: (incidentId: string) => Promise<RecoveryScope>;
  onResourceRecreated?: (guildId: string, previousResourceId: string, nextResourceId: string) => Promise<unknown>;
  logger?: (level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>) => void;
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

const MAX_ATTEMPTS = 3;

const RECREATED_WITH_REMAP: ReadonlySet<RecoveryOperationKind> = new Set<RecoveryOperationKind>(["recreate-role", "recreate-channel", "recreate-webhook"]);

export function createRaidRecoveryRuntime(deps: RaidRecoveryDeps) {
  const snapshots = createRaidSnapshotRepository(deps.RaidSnapshotModel);
  const now = deps.now ?? Date.now;

  async function refreshBaseline(guild: RecoveryGuildPort): Promise<boolean> {
    const lookup = await snapshots.readBaseline(guild.id).then(found => ({ found })).catch(() => null);
    if (!lookup) return false;
    const baseline = lookup.found;
    if (!needsRefresh(baseline, now())) return false;
    const snapshot = await guild.captureSnapshot(baseline?.snapshot ?? null).catch(() => null);
    if (!snapshot) return false;
    return snapshots.writeBaseline(guild.id, { ...snapshot, capturedAt: new Date(now()) }).catch(() => false);
  }

  async function freezeBaseline(guildId: string): Promise<boolean> {
    return snapshots.freezeBaseline(guildId, new Date(now())).catch(() => false);
  }

  async function releaseBaseline(guildId: string): Promise<boolean> {
    return snapshots.thawBaseline(guildId).catch(() => false);
  }

  async function captureBeforeContainment(
    guild: RecoveryGuildPort,
    incidentId: string,
    incidentStartedAt: Date = new Date(now())
  ): Promise<CaptureOutcome> {
    const existing = await snapshots.read(incidentId).catch(() => null);
    if (existing) return { kind: "already-captured" };

    try {
      const baseline = await snapshots.readBaseline(guild.id).catch(() => null);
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

  async function rememberRecreated(guildId: string, previousId: string, nextId: string): Promise<boolean> {
    return snapshots.rememberRemap(baselineId(guildId), { previousId, nextId }).catch(() => false);
  }

  async function adoptReplacement(
    guild: RecoveryGuildPort,
    snapshot: RaidSnapshot,
    operation: RecoveryOperation,
    nextId: string,
    remaps: readonly RoleRemap[],
    recreated: readonly ResourceRemap[]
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
      ? { status: "done", detail: tr`recreat de moderation-guard cu ID nou ${nextId}` }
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
    }).catch(() => false);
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

    if (operation.kind === "remove-extra-channel" || operation.kind === "remove-extra-role") {
      const removed = await guild.removeExtraResource(
        operation.kind === "remove-extra-role" ? "role" : "channel",
        operation.resourceId
      );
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

  async function restore(guild: RecoveryGuildPort, incidentId: string): Promise<RecoveryOutcome> {
    const lookup = await snapshots.read(incidentId).then(found => ({ found })).catch(() => null);
    if (!lookup) return { kind: "unavailable" };
    const record = lookup.found;
    if (!record) return { kind: "no-snapshot" };

    if (record.operations.length > 0 && !record.operations.some(operation => operation.status === "pending")) {
      return { kind: "restored", operations: record.operations, complete: recoveryComplete(record.operations) };
    }

    const current = await guild.readCurrentState().catch(() => null);
    if (!current) return { kind: "unavailable" };

    const expected = withManualLocks(record.snapshot, current.lockedChannelIds ?? [], guild.id);

    const baseline = await snapshots.readBaseline(guild.id).then(found => ({ found })).catch(() => null);
    if (!baseline) return { kind: "unavailable" };

    const existing = new Set([...current.channelIds, ...current.roleIds, ...(current.webhookIds ?? [])]);
    const persisted = liveReplacements([...(baseline.found?.remaps ?? []), ...record.remaps], existing);
    const ownRemaps = new Map(record.remaps.map(entry => [entry.previousId, entry.nextId]));
    const remaps: RoleRemap[] = persisted.map(entry => ({ previousRoleId: entry.previousId, nextRoleId: entry.nextId }));
    const recreated: ResourceRemap[] = [...persisted];

    let planned: readonly RecoveryOperation[] = record.operations;
    if (planned.length === 0) {
      const scope = deps.readIncidentScope ? await deps.readIncidentScope(incidentId).catch(() => null) : {};
      if (!scope) return { kind: "unavailable" };
      planned = planRecovery(expected, current, scope);
      if (planned.length === 0) return { kind: "nothing-to-restore" };
      if (!await snapshots.savePlan(incidentId, planned).catch(() => false)) return { kind: "unavailable" };
    }

    const live: Partial<Record<RecoveryOperationKind, Set<string>>> = {
      "recreate-channel": new Set(current.channelIds),
      "recreate-role": new Set(current.roleIds),
      "recreate-webhook": new Set(current.webhookIds ?? []),
      "restore-invite": new Set(current.inviteCodes ?? []),
      "restore-protection": new Set(SNAPSHOT_PROTECTION_KEYS.filter(key => current.protections?.[key]))
    };
    const unreadable = unreadableRecoveryKinds(current);

    for (const operation of planned) {
      if (operation.status !== "pending") continue;

      const liveSet = live[operation.kind];
      const alreadyThere = liveSet !== undefined && liveSet.has(operation.resourceId);
      if (alreadyThere) {
        await snapshots.markOperation(incidentId, operation.kind, operation.resourceId, "skipped", tr`resursa exista deja`).catch(() => false);
        continue;
      }
      const earlier = persisted.find(entry => entry.previousId === operation.resourceId);
      const replaced = earlier !== undefined && RECREATED_WITH_REMAP.has(operation.kind);
      if (replaced && ownRemaps.get(earlier.previousId) === earlier.nextId) {
        await snapshots
          .markOperation(incidentId, operation.kind, operation.resourceId, "done", tr`recreat anterior cu ID nou ${earlier.nextId}`)
          .catch(() => false);
        continue;
      }
      if (operation.attempts >= MAX_ATTEMPTS) {
        await snapshots
          .markOperation(incidentId, operation.kind, operation.resourceId, "owner-intervention-required", tr`esuat de ${operation.attempts} ori`)
          .catch(() => false);
        continue;
      }
      if (unreadable.has(operation.kind)) {
        await snapshots.markOperation(incidentId, operation.kind, operation.resourceId, "pending", UNREADABLE_STATE_DETAIL).catch(() => false);
        continue;
      }

      const before = recreated.length;
      const applied = replaced
        ? adoptReplacement(guild, expected, operation, earlier.nextId, remaps, recreated)
        : applyOperation(guild, incidentId, expected, operation, remaps, recreated);
      const result = await applied.catch(() => ({
        status: "pending" as const,
        detail: tr`eroare la aplicare`
      }));
      for (const remap of recreated.slice(before)) {
        await snapshots.rememberRemap(incidentId, remap).catch(() => false);
      }
      await snapshots.markOperation(incidentId, operation.kind, operation.resourceId, result.status, result.detail).catch(() => false);
    }

    const unlinked: string[] = [];
    for (const entry of recreated) {
      await deps.onResourceRecreated?.(guild.id, entry.previousId, entry.nextId).catch(() => { unlinked.push(entry.nextId); });
    }
    if (unlinked.length > 0) {
      await guild.publish(tr`Protectia resurselor nu a putut fi mutata pe ID-urile noi: ${unlinked.slice(0, 20).join(", ")}${unlinked.length > 20 ? tr` si inca ${unlinked.length - 20}` : ""}. Verifica-le cu \`/protected-resource action:list\`.`).catch(() => undefined);
    }

    const after = await snapshots.read(incidentId).catch(() => null);
    const operations = after?.operations ?? planned;
    const complete = recoveryComplete(operations);

    await guild.publish(`Anti-raid ${incidentId}: ${describeRecovery(operations)}`).catch(() => undefined);

    return { kind: "restored", operations, complete };
  }

  return { refreshBaseline, freezeBaseline, releaseBaseline, captureBeforeContainment, rememberRecreated, restore };
}
