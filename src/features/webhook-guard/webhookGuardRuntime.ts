"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import { createKeyedSerial } from "../../shared/keyedSerial.js";
import { lookupApproval } from "../moderation-guard/approvalLookup.js";
import { createWebhookSnapshotRepository } from "./webhookSnapshotRepository.js";
import { applyChanges, describeChanges, diffWebhooks, undoChanges } from "./webhookGuardTypes.js";
import { type SanctionRole } from "../moderation-guard/elevatedRoleSanction.js";
import { APPROVAL_UNREADABLE_OUTCOME, describeSanctionOutcome, executeElevatedRoleSanction } from "../moderation-guard/elevatedRoleSanction.js";

import type { WebhookSnapshotModelLike } from "./webhookSnapshotRepository.js";
import type { WebhookChange, WebhookSnapshotEntry } from "./webhookGuardTypes.js";
import { tr, msg, translated } from "../../shared/language/botLanguage.js";

interface WebhookGuardActor {
  roles: readonly SanctionRole[];
  removeRoles(roleIds: readonly string[], reason: string): Promise<unknown>;
}

export interface WebhookGuardChannel {
  guildId: string;
  channelId: string;
  channelName: string;
  ownerId: string | null;
  selfBotId?: string | null;
  botHighestRolePosition: number | null;
  everyoneRoleId: string;
  listWebhooks(): Promise<WebhookSnapshotEntry[]>;
  findAuditActor(change: Pick<WebhookChange, "kind" | "webhookId">): Promise<string | null>;
  deleteWebhook(webhookId: string, reason: string): Promise<void>;
  editWebhook(webhookId: string, patch: { name: string; avatar: string | null }, reason: string): Promise<void>;
  recreateWebhook(entry: WebhookSnapshotEntry, reason: string): Promise<string | null>;
  resolveActor(actorId: string): Promise<WebhookGuardActor | null>;
}

export interface WebhookBaselineChannel {
  channelId: string;
  entries: readonly WebhookSnapshotEntry[];
}

interface WebhookGuardGate {
  readSituation(guildId: string): Promise<{ guardEnabled: boolean; raidConfirmed: boolean; unavailable?: boolean }>;
  consumeApproval(guildId: string, actorId: string, channelId: string, action: string, webhookId: string): Promise<{ _id: string } | null>;
}

export interface WebhookGuardDeps {
  WebhookSnapshotModel: WebhookSnapshotModelLike;
  gate: WebhookGuardGate;
  publish: (guildId: string, message: string) => Promise<unknown>;
  recordAudit: (guildId: string, entry: { userId: string; action: string; details: string }) => Promise<void>;
  reportRaidActor?: (guildId: string, actorId: string, surface: string) => Promise<unknown>;
  rememberRecreated?: (guildId: string, previousId: string, nextId: string) => Promise<unknown>;
  reportRaidWebhook?: (guildId: string, webhookId: string) => Promise<unknown>;
  logger?: LoggerFunction;
  now?: () => number;
}

export type WebhookGuardOutcome =
  | { kind: "guard-disabled" }
  | { kind: "guard-unavailable" }
  | { kind: "raid-active" }
  | { kind: "no-change" }
  | { kind: "baseline-captured" }
  | { kind: "actor-unknown"; changes: readonly WebhookChange[] }
  | { kind: "allowed-owner" }
  | { kind: "allowed-approval"; requestId: string }
  | { kind: "reverted"; changes: readonly WebhookChange[]; corrected: number; failed: number };

const REASON = msg("Protectie moderation-guard: webhook modificat fara aprobare de tip webhook");

export function createWebhookGuardRuntime(deps: WebhookGuardDeps) {
  const snapshots = createWebhookSnapshotRepository(deps.WebhookSnapshotModel);
  const now = deps.now ?? Date.now;
  const inOrder = createKeyedSerial();

  async function capture(channel: Pick<WebhookGuardChannel, "guildId" | "channelId">, entries: readonly WebhookSnapshotEntry[], stillUnresolved = false): Promise<void> {
    await snapshots.write(channel.guildId, channel.channelId, entries, new Date(now()), stillUnresolved).catch(error => {
      deps.logger?.("WARN", "WEBHOOK_GUARD", "Snapshotul de webhook-uri nu a putut fi salvat", {
        guildId: channel.guildId,
        channelId: channel.channelId,
        error: error instanceof Error ? error.message : String(error)
      });
    });
  }

  async function correct(channel: WebhookGuardChannel, change: WebhookChange): Promise<boolean> {
    if (change.kind === "create") {
      await channel.deleteWebhook(change.webhookId, translated(REASON));
      return true;
    }
    if (change.kind === "update" && change.previous) {
      await channel.editWebhook(change.webhookId, { name: change.previous.name, avatar: change.previous.avatar }, translated(REASON));
      return true;
    }
    if (change.kind === "delete" && change.previous) {
      const recreated = await channel.recreateWebhook(change.previous, translated(REASON));
      if (recreated) await deps.rememberRecreated?.(channel.guildId, change.webhookId, recreated).catch(() => undefined);
      return recreated !== null;
    }
    return false;
  }

  async function advanceSnapshot(channel: WebhookGuardChannel, corrected: boolean, unresolved: readonly WebhookChange[]): Promise<void> {
    if (!corrected) {
      deps.logger?.("WARN", "WEBHOOK_GUARD", "Snapshotul NU avanseaza: o corectie a esuat, deci starea live nu e de incredere", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return;
    }
    const verified = await channel.listWebhooks().catch(() => null);
    if (!verified) {
      deps.logger?.("WARN", "WEBHOOK_GUARD", "Snapshotul NU avanseaza: recitirea de dupa corectie a esuat", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return;
    }
    await capture(channel, undoChanges(verified, unresolved), unresolved.length > 0);
  }

  async function revertChanges(channel: WebhookGuardChannel, changes: readonly WebhookChange[]): Promise<number> {
    let failed = 0;
    for (const change of changes) {
      const done = await correct(channel, change).catch(() => false);
      if (!done) failed += 1;
    }
    return failed;
  }

  async function sanction(
    channel: WebhookGuardChannel,
    actorId: string,
    changes: readonly WebhookChange[],
    failed: number,
    approvalReadable: boolean
  ): Promise<void> {
    const outcome = !approvalReadable ? APPROVAL_UNREADABLE_OUTCOME : await executeElevatedRoleSanction({
      resolveActor: () => channel.resolveActor(actorId),
      botHighestRolePosition: () => channel.botHighestRolePosition,
      everyoneRoleId: channel.everyoneRoleId,
      reason: translated(REASON)
    });

    if (outcome.ownerInterventionRequired) {
      deps.logger?.("ERROR", "WEBHOOK_GUARD", "Sanctiunea autorului nu s-a aplicat complet", {
        guildId: channel.guildId,
        actorId,
        blocked: outcome.blocked.length,
        failed: outcome.failed.length,
        verified: outcome.verified
      });
    }

    const lines = [
      approvalReadable
        ? tr`<@${actorId}> a modificat webhook-uri fara aprobare.`
        : tr`<@${actorId}> a modificat webhook-uri, iar aprobarea nu a putut fi verificata.`,
      tr`Canal: ${channel.channelName || channel.channelId}`,
      tr`Modificari: ${describeChanges(changes)}`,
      failed === 0
        ? tr`Toate modificarile au fost corectate din snapshot.`
        : tr`${failed} din ${changes.length} modificari NU au putut fi corectate; verificare manuala necesara.`,
      tr`Un webhook recreat primeste un URL nou; integrarile care foloseau URL-ul vechi trebuie reconfigurate.`,
      describeSanctionOutcome(outcome)
    ];
    await deps.publish(channel.guildId, lines.join("\n")).catch(() => undefined);
  }

  async function reportRaidCreatedWebhooks(guildId: string, changes: readonly WebhookChange[]): Promise<void> {
    for (const change of changes) {
      if (change.kind !== "create") continue;
      await deps.reportRaidWebhook?.(guildId, change.webhookId).catch(() => undefined);
    }
  }

  function handleWebhookUpdate(channel: WebhookGuardChannel): Promise<WebhookGuardOutcome> {
    return inOrder(`${channel.guildId}:${channel.channelId}`, () => reviewWebhooks(channel));
  }

  function handleChannelCreate(guildId: string, channelId: string): Promise<void> {
    return inOrder(`${guildId}:${channelId}`, async () => {
      const situation = await deps.gate.readSituation(guildId).catch(() => null);
      if (situation && !situation.unavailable && !situation.guardEnabled) return;
      await capture({ guildId, channelId }, []);
    });
  }

  async function reviewWebhooks(channel: WebhookGuardChannel): Promise<WebhookGuardOutcome> {
    const situation = await deps.gate.readSituation(channel.guildId).catch(() => null);
    if (!situation || situation.unavailable) {
      deps.logger?.("WARN", "WEBHOOK_GUARD", "Setarile guard-ului nu au putut fi citite; snapshotul anterior se pastreaza", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return { kind: "guard-unavailable" };
    }

    let record: Awaited<ReturnType<typeof snapshots.read>> = null;
    try {
      record = await snapshots.read(channel.guildId, channel.channelId);
    } catch {
      deps.logger?.("WARN", "WEBHOOK_GUARD", "Snapshotul webhook nu a putut fi citit; starea curenta nu suprascrie baseline-ul", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return { kind: "guard-unavailable" };
    }

    const current = await channel.listWebhooks().catch(() => null);
    if (!current) {
      deps.logger?.("WARN", "WEBHOOK_GUARD", "Webhook-urile canalului nu au putut fi citite; modificarea nu a fost verificata", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return { kind: "guard-unavailable" };
    }

    if (!record) {
      if (!situation.guardEnabled) return { kind: "guard-disabled" };
      if (situation.raidConfirmed) return { kind: "no-change" };
      await capture(channel, current);
      if (current.length > 0) {
        await deps.publish(channel.guildId, [
          tr`Canalul ${channel.channelName || channel.channelId} nu avea o stare de referinta pentru webhook-uri; cea curenta a fost acceptata fara verificare.`,
          tr`Webhook-uri existente: ${current.length}. Verifica-le manual: numai modificarile urmatoare vor cere aprobare.`
        ].join("\n")).catch(() => undefined);
      }
      return { kind: "baseline-captured" };
    }
    const changes = diffWebhooks(record.entries, current);
    const raidActive = situation.raidConfirmed;

    if (raidActive) await reportRaidCreatedWebhooks(channel.guildId, changes);

    if (!situation.guardEnabled) {
      await capture(channel, current);
      return { kind: "guard-disabled" };
    }

    if (changes.length === 0) return { kind: "no-change" };

    const changesByActor = new Map<string | null, WebhookChange[]>();
    const authors = await Promise.all(changes.map(change => channel.findAuditActor(change).catch(() => null)));
    changes.forEach((change, index) => {
      const actorId = authors[index] ?? null;
      changesByActor.set(actorId, [...changesByActor.get(actorId) ?? [], change]);
    });
    const unresolved = changesByActor.get(null) ?? [];
    if (unresolved.length > 0) await reportUnknownAuthor(channel, unresolved);

    const accepted: WebhookChange[] = [];
    const approvals: string[] = [];
    const refused: Array<{ actorId: string; changes: WebhookChange[]; approvalReadable: boolean }> = [];
    for (const [actorId, authored] of changesByActor) {
      if (actorId === null) continue;
      if (actorId === channel.ownerId || actorId === channel.selfBotId) {
        accepted.push(...authored);
        continue;
      }
      if (raidActive) {
        refused.push({ actorId, changes: authored, approvalReadable: true });
        continue;
      }
      const review = await reviewApprovals(channel, actorId, authored);
      accepted.push(...review.approved);
      approvals.push(...review.approvals);
      if (review.unapproved.length > 0) refused.push({ actorId, changes: review.unapproved, approvalReadable: review.approvalReadable });
    }
    if (accepted.length > 0) await capture(channel, applyChanges(record.entries, accepted), unresolved.length > 0);

    if (refused.length === 0) {
      if (approvals.length > 0) return { kind: "allowed-approval", requestId: approvals.join(",") };
      return accepted.length > 0 ? { kind: "allowed-owner" } : { kind: "actor-unknown", changes: unresolved };
    }

    let failed = 0;
    for (const refusal of refused) {
      const failedHere = await revertChanges(channel, refusal.changes);
      failed += failedHere;
      if (raidActive) await deps.reportRaidActor?.(channel.guildId, refusal.actorId, "webhook").catch(() => undefined);
      await deps.recordAudit(channel.guildId, {
        userId: refusal.actorId,
        action: raidActive ? "webhook-change-reverted-in-raid" : "webhook-change-reverted",
        details: `channelId=${channel.channelId}; modificari=${describeChanges(refusal.changes)}; necorectate=${failedHere}`
      }).catch(() => undefined);
      if (!raidActive) await sanction(channel, refusal.actorId, refusal.changes, failedHere, refusal.approvalReadable);
    }
    await advanceSnapshot(channel, failed === 0, unresolved);
    const reverted = refused.flatMap(refusal => refusal.changes);
    return { kind: "reverted", changes: reverted, corrected: reverted.length - failed, failed };
  }

  async function reportUnknownAuthor(channel: WebhookGuardChannel, changes: readonly WebhookChange[]): Promise<void> {
    const firstReport = await snapshots
      .markOwnerIntervention(channel.guildId, channel.channelId, new Date(now()))
      .catch(() => true);
    deps.logger?.("ERROR", "WEBHOOK_GUARD", "Webhook modificat fara autor identificabil; snapshotul anterior se pastreaza", {
      guildId: channel.guildId,
      channelId: channel.channelId,
      modificari: changes.length,
      raportatAcum: firstReport
    });
    if (!firstReport) return;
    await deps.publish(channel.guildId, [
      tr`Webhook-uri modificate in ${channel.channelName || channel.channelId} fara autor identificabil in Audit Log.`,
      tr`Modificari: ${describeChanges(changes)}`,
      tr`Snapshotul de referinta NU a fost actualizat: o modificare neautorizata nu are voie sa devina baseline doar fiindca Audit Log a intarziat.`,
      tr`Verifica manual webhook-urile canalului. Dupa ce confirmi starea corecta, ruleaza din nou protectia cu \`/start moderation-guard\`, ca sa se recaptureze baseline-ul.`
    ].join("\n")).catch(() => undefined);
  }

  async function reviewApprovals(channel: WebhookGuardChannel, actorId: string, changes: readonly WebhookChange[]) {
    const approvals: string[] = [];
    const approved: WebhookChange[] = [];
    const unapproved: WebhookChange[] = [];
    let approvalReadable = true;
    for (const change of changes) {
      const lookup = await lookupApproval(() => deps.gate
        .consumeApproval(channel.guildId, actorId, channel.channelId, change.kind, change.webhookId));
      if (lookup.approval) {
        approvals.push(lookup.approval._id);
        approved.push(change);
        continue;
      }
      if (!lookup.readable) approvalReadable = false;
      unapproved.push(change);
    }
    return { approvals, approved, unapproved, approvalReadable };
  }

  async function captureGuildBaseline(guildId: string, channels: readonly WebhookBaselineChannel[] | null): Promise<boolean> {
    if (!channels) return false;
    const situation = await deps.gate.readSituation(guildId).catch(() => null);
    if (!situation || situation.unavailable || situation.raidConfirmed) return false;
    const at = new Date(now());
    try {
      for (const channel of channels) await snapshots.write(guildId, channel.channelId, channel.entries, at);
      await snapshots.removeOtherChannels(guildId, channels.map(channel => channel.channelId));
      return true;
    } catch (error: unknown) {
      deps.logger?.("WARN", "WEBHOOK_GUARD", "Baseline-ul webhook al serverului nu a putut fi salvat", {
        guildId,
        error: error instanceof Error ? error.message : String(error)
      });
      return false;
    }
  }

  return { handleWebhookUpdate, handleChannelCreate, captureGuildBaseline };
}

export interface WebhookGuardRuntime<TChannel = never> {
  handleWebhookUpdate: (channel: TChannel) => Promise<void>;
  handleChannelCreate: (channel: TChannel) => Promise<void>;
  captureBaseline: (guildId: string) => Promise<boolean>;
}
