"use strict";

import { requiredId, sameKnownId } from "../../shared/knownIds.js";
import { createFailureLog } from "../../shared/failureLog.js";
import type { RememberUnfinishedSanction } from "../moderation-guard/unfinishedSanctions.js";
import { timeNow } from "../../shared/clock.js";
import type { FoundAuthor } from "../../shared/changeAuthor.js";
import { missedChangeNote } from "../change-review/missedChangeNote.js";
import type { ApprovedChange } from "../moderation-guard/permissionRequestRepository.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createKeyedSerial } from "../../shared/keyedSerial.js";
import { decideChange, escalateRefusedInRaid, isTrustedAuthor, readGuardState, sanctionRefusedChange, type GuardSituationReader, type RefusedChange, type ReportRaidActor } from "../moderation-guard/guardedChangeReview.js";
import type { RememberPermittedChange } from "../anti-raid/permittedChanges.js";
import { createWebhookSnapshotRepository } from "./webhookSnapshotRepository.js";
import { applyChanges, describeChanges, diffWebhooks, undoChanges } from "./webhookGuardTypes.js";
import { describeSanctionOutcome, type SanctionServer } from "../moderation-guard/elevatedRoleSanction.js";

import type { WebhookSnapshotModelLike } from "./webhookSnapshotRepository.js";
import type { WebhookChange, WebhookSnapshotEntry } from "./webhookGuardTypes.js";
import { tr, msg, translated } from "../../shared/language/botLanguage.js";
import { errorMessage } from "../../shared/errors.js";

export interface WebhookGuardChannel extends SanctionServer {
  guildId: string;
  channelId: string;
  channelName: string;
  ownerId: string | null;
  selfBotId?: string | null;
  listWebhooks: () => Promise<WebhookSnapshotEntry[]>;
  findAuditActor: (change: Pick<WebhookChange, "kind" | "webhookId"> & Partial<WebhookChange>) => Promise<FoundAuthor | null>;
  reviewsMissedChange?: boolean;
  deleteWebhook: (webhookId: string, reason: string) => Promise<void>;
  editWebhook: (webhookId: string, patch: { name: string; avatar: string | null }, reason: string) => Promise<void>;
  recreateWebhook: (entry: WebhookSnapshotEntry, reason: string) => Promise<string | null>;
}

export interface WebhookBaselineChannel {
  channelId: string;
  entries: readonly WebhookSnapshotEntry[];
}

interface WebhookGuardGate extends GuardSituationReader {
  consumeApproval: (guildId: string, actorId: string, channelId: string, action: string, webhookId: string, change: ApprovedChange) => Promise<{ _id: string } | null>;
}

interface RefusedWebhooks {
  refusal: RefusedChange;
  changes: WebhookChange[];
  settled: boolean;
  madeAt: number;
}

export interface WebhookGuardDeps {
  WebhookSnapshotModel: WebhookSnapshotModelLike;
  gate: WebhookGuardGate;
  publish: (guildId: string, message: string) => Promise<unknown>;
  recordAudit: (guildId: string, entry: { userId: string; action: string; details: string }) => Promise<void>;
  reportRaidActor: ReportRaidActor;
  rememberPermitted: RememberPermittedChange;
  rememberRecreated: (guildId: string, previousId: string, nextId: string) => Promise<unknown>;
  reportRaidWebhook: (guildId: string, webhookId: string) => Promise<unknown>;
  logger: LoggerFunction;
  retrySanctionLater: RememberUnfinishedSanction;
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
  const failures = createFailureLog(deps.logger, "WEBHOOK_GUARD");
  const snapshots = createWebhookSnapshotRepository(deps.WebhookSnapshotModel);
  const now = deps.now ?? timeNow;
  const inOrder = createKeyedSerial();

  async function capture(channel: Pick<WebhookGuardChannel, "guildId" | "channelId">, entries: readonly WebhookSnapshotEntry[], stillUnresolved = false): Promise<void> {
    await snapshots.write(channel.guildId, channel.channelId, entries, new Date(now()), stillUnresolved).catch(error => {
      deps.logger("WARN", "WEBHOOK_GUARD", "Snapshotul de webhook-uri nu a putut fi salvat", {
        guildId: channel.guildId,
        channelId: channel.channelId,
        error: errorMessage(error)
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
      if (recreated) await deps.rememberRecreated(channel.guildId, change.webhookId, recreated).catch(failures.instead("rememberRecreated", undefined, channel.guildId));
      return recreated !== null;
    }
    return false;
  }

  async function advanceSnapshot(channel: WebhookGuardChannel, corrected: boolean, expected: readonly WebhookSnapshotEntry[], reverted: readonly WebhookChange[], unresolved: readonly WebhookChange[]): Promise<void> {
    if (!corrected) {
      deps.logger("WARN", "WEBHOOK_GUARD", "Snapshotul NU avanseaza: o corectie a esuat, deci starea live nu e de incredere", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return;
    }
    const verified = await channel.listWebhooks().catch(failures.instead("channel.listWebhooks", null, channel.guildId));
    if (!verified) {
      deps.logger("WARN", "WEBHOOK_GUARD", "Snapshotul NU avanseaza: recitirea de dupa corectie a esuat", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return;
    }
    const restored = new Set(reverted.flatMap(change => change.kind === "delete" ? [change.webhookId] : []));
    const notReviewed = diffWebhooks(expected, verified).filter(change => !restored.has(change.webhookId)
      && !(change.kind === "create" && sameKnownId(change.current?.creatorId, channel.selfBotId)));
    await capture(channel, undoChanges(verified, notReviewed), unresolved.length > 0);
  }

  async function revertChanges(channel: WebhookGuardChannel, changes: readonly WebhookChange[], accepted: readonly WebhookChange[]): Promise<number> {
    let failed = 0;
    for (const change of changes) {
      const restored = change.kind === "delete" ? accepted.find(({ kind, name, current }) =>
        kind === "create" && name === change.name && sameKnownId(current?.creatorId, channel.selfBotId)) : undefined;
      if (restored) {
        await deps.rememberRecreated(channel.guildId, change.webhookId, restored.webhookId).catch(failures.instead("rememberRecreated", undefined, channel.guildId));
        continue;
      }
      const done = await correct(channel, change).catch(failures.instead("correct", false, channel.guildId));
      if (!done) failed += 1;
    }
    return failed;
  }

  async function sanction(
    channel: WebhookGuardChannel,
    actorId: string,
    { refusal, changes, madeAt }: RefusedWebhooks
  ): Promise<(failed: number) => Promise<void>> {
    const { approvalReadable } = refusal;
    const outcome = await sanctionRefusedChange(refusal, {
      guildId: channel.guildId,
      scope: "WEBHOOK_GUARD",
      reason: translated(REASON),
      logger: deps.logger,
      retryLater: deps.retrySanctionLater,
      server: channel
    });

    return failed => deps.publish(channel.guildId, [
      approvalReadable
        ? tr`<@${actorId}> a modificat webhook-uri fara aprobare.`
        : tr`<@${actorId}> a modificat webhook-uri, iar aprobarea nu a putut fi verificata.`,
      tr`Canal: ${channel.channelName || channel.channelId}`,
      tr`Modificari: ${describeChanges(changes)}`,
      failed === 0
        ? tr`Toate modificarile au fost corectate din snapshot.`
        : tr`${failed} din ${changes.length} modificari NU au putut fi corectate; verificare manuala necesara.`,
      tr`Un webhook recreat primeste un URL nou; integrarile care foloseau URL-ul vechi trebuie reconfigurate.`,
      describeSanctionOutcome(outcome),
      ...missedChangeNote(channel.reviewsMissedChange ? madeAt : null)
    ].join("\n")).then(() => undefined, failures.instead("publish", undefined, channel.guildId));
  }

  async function reportRaidCreatedWebhooks(guildId: string, changes: readonly WebhookChange[]): Promise<void> {
    for (const change of changes) {
      if (change.kind !== "create") continue;
      await deps.reportRaidWebhook(guildId, change.webhookId).catch(failures.instead("reportRaidWebhook", undefined, guildId));
    }
  }

  function handleWebhookUpdate(channel: WebhookGuardChannel): Promise<WebhookGuardOutcome> {
    return inOrder(`${channel.guildId}:${channel.channelId}`, () => reviewWebhooks(channel));
  }

  function handleChannelCreate(guildId: string, channelId: string): Promise<void> {
    return inOrder(`${guildId}:${channelId}`, async () => {
      if ((await readGuardState(deps.gate, guildId, failures)).mode === "off") return;
      await capture({ guildId, channelId }, []);
    });
  }

  async function reviewWebhooks(channel: WebhookGuardChannel): Promise<WebhookGuardOutcome> {
    const { mode, raidConfirmed } = await readGuardState(deps.gate, channel.guildId, failures);
    if (channel.reviewsMissedChange && (mode === "off" || mode === "raid")) return mode === "off" ? { kind: "guard-disabled" } : { kind: "raid-active" };
    if (mode === "unreadable") {
      deps.logger("WARN", "WEBHOOK_GUARD", "Setarile guard-ului nu au putut fi citite; snapshotul anterior se pastreaza", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return { kind: "guard-unavailable" };
    }

    let record: Awaited<ReturnType<typeof snapshots.read>> = null;
    try {
      record = await snapshots.read(channel.guildId, channel.channelId);
    } catch (error: unknown) {
      failures.note("snapshots.read", error, channel.guildId);
      deps.logger("WARN", "WEBHOOK_GUARD", "Snapshotul webhook nu a putut fi citit; starea curenta nu suprascrie baseline-ul", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return { kind: "guard-unavailable" };
    }

    const current = await channel.listWebhooks().catch(failures.instead("channel.listWebhooks", null, channel.guildId));
    if (!current) {
      deps.logger("WARN", "WEBHOOK_GUARD", "Webhook-urile canalului nu au putut fi citite; modificarea nu a fost verificata", {
        guildId: channel.guildId,
        channelId: channel.channelId
      });
      return { kind: "guard-unavailable" };
    }

    if (!record) {
      if (mode === "off") return { kind: "guard-disabled" };
      if (raidConfirmed) return { kind: "no-change" };
      await capture(channel, current);
      if (current.length > 0) {
        await deps.publish(channel.guildId, [
          tr`Canalul ${channel.channelName || channel.channelId} nu avea o stare de referinta pentru webhook-uri; cea curenta a fost acceptata fara verificare.`,
          tr`Webhook-uri existente: ${current.length}. Verifica-le manual: numai modificarile urmatoare vor cere aprobare.`
        ].join("\n")).catch(failures.instead("publish", undefined, channel.guildId));
      }
      return { kind: "baseline-captured" };
    }
    const changes = diffWebhooks(record.entries, current);
    if (changes.length === 0 && mode !== "off") return { kind: "no-change" };
    const authors = await authorsOf(channel, mode === "off" && !raidConfirmed ? [] : changes);

    if (mode === "off") {
      if (raidConfirmed) await reportRaidCreatedWebhooks(channel.guildId, changes.filter((_, index) => !isTrustedAuthor(channel, authors[index]?.executorId ?? null)));
      await capture(channel, current);
      return { kind: "guard-disabled" };
    }

    const { accepted, approvals, unresolved, refused } = await decideEach(channel, changes, authors);
    if (mode === "raid") await reportRaidCreatedWebhooks(channel.guildId, [...unresolved, ...refused.flatMap(entry => entry.changes)]);
    if (unresolved.length > 0) await reportUnknownAuthor(channel, unresolved);
    if (accepted.length > 0) await capture(channel, applyChanges(record.entries, accepted), unresolved.length > 0);

    if (refused.length === 0) {
      if (approvals.length > 0) return { kind: "allowed-approval", requestId: approvals.join(",") };
      return accepted.length > 0 ? { kind: "allowed-owner" } : { kind: "actor-unknown", changes: unresolved };
    }

    let failed = 0;
    for (const entry of refused) {
      const actorId = requiredId(entry.refusal.actorId, "refusal.actorId");
      const report = mode === "on" && !entry.settled ? await sanction(channel, actorId, entry) : null;
      const failedHere = await revertChanges(channel, entry.changes, accepted);
      failed += failedHere;
      if (entry.settled) continue;
      if (mode === "raid") await escalateRefusedInRaid(deps.reportRaidActor, channel.guildId, entry.refusal, "webhook", failures);
      await deps.recordAudit(channel.guildId, {
        userId: actorId,
        action: mode === "raid" ? "webhook-change-reverted-in-raid" : "webhook-change-reverted",
        details: `channelId=${channel.channelId}; modificari=${describeChanges(entry.changes)}; necorectate=${failedHere}`
      }).catch(failures.instead("recordAudit", undefined, channel.guildId));
      await report?.(failedHere);
    }
    const reverted = refused.flatMap(entry => entry.changes);
    await advanceSnapshot(channel, failed === 0, applyChanges(record.entries, accepted), reverted, unresolved);
    return { kind: "reverted", changes: reverted, corrected: reverted.length - failed, failed };
  }

  async function reportUnknownAuthor(channel: WebhookGuardChannel, changes: readonly WebhookChange[]): Promise<void> {
    const firstReport = await snapshots
      .markOwnerIntervention(channel.guildId, channel.channelId, new Date(now()))
      .catch(failures.instead("snapshots.markOwnerIntervention", true, channel.guildId));
    if (!firstReport && channel.reviewsMissedChange) return;
    deps.logger("ERROR", "WEBHOOK_GUARD", "Webhook modificat fara autor identificabil; snapshotul anterior se pastreaza", {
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
    ].join("\n")).catch(failures.instead("publish", undefined, channel.guildId));
  }

  function authorsOf(channel: WebhookGuardChannel, changes: readonly WebhookChange[]): Promise<(FoundAuthor | null)[]> {
    return Promise.all(changes.map(change => channel.findAuditActor(change).catch((error: unknown) => {
      if (channel.reviewsMissedChange) throw error;
      return null;
    })));
  }

  async function decideEach(channel: WebhookGuardChannel, changes: readonly WebhookChange[], authors: readonly (FoundAuthor | null)[]) {
    const approvals: string[] = [];
    const accepted: WebhookChange[] = [];
    const unresolved: WebhookChange[] = [];
    const refusedByActor = new Map<string, RefusedWebhooks>();
    for (const [index, change] of changes.entries()) {
      const author = authors[index];
      const made = { entryId: author?.entryId ?? null, madeAt: author?.madeAt ?? now() };
      const decision = await decideChange(channel, author?.executorId ?? null, actorId => deps.gate
        .consumeApproval(channel.guildId, actorId, channel.channelId, change.kind, change.webhookId, made), failures.instead("consumeApproval", null, channel.guildId));
      if (channel.reviewsMissedChange && decision.kind === "refused" && !decision.approvalReadable) throw new Error("Aprobarile nu au putut fi citite.");
      if (decision.kind !== "refused") {
        accepted.push(change);
        if (decision.kind === "approved") approvals.push(decision.approval._id);
        if (decision.kind === "approved" && change.kind === "delete") {
          await deps.rememberPermitted(channel.guildId, { at: new Date(now()), kind: "webhook", resourceId: change.webhookId, before: null, after: null }).catch(failures.instead("rememberPermitted", undefined, channel.guildId));
        }
        continue;
      }
      if (!decision.actorId) {
        unresolved.push(change);
        continue;
      }
      const earlier = refusedByActor.get(decision.actorId);
      refusedByActor.set(decision.actorId, {
        refusal: { ...decision, approvalReadable: decision.approvalReadable && earlier?.refusal.approvalReadable !== false },
        changes: [...earlier?.changes ?? [], change],
        settled: author?.settled === true && earlier?.settled !== false,
        madeAt: Math.max(made.madeAt, earlier?.madeAt ?? 0)
      });
    }
    return { approvals, accepted, unresolved, refused: [...refusedByActor.values()] };
  }

  async function captureGuildBaseline(guildId: string, channels: readonly WebhookBaselineChannel[] | null): Promise<boolean> {
    if (!channels) return false;
    const { mode, raidConfirmed } = await readGuardState(deps.gate, guildId, failures);
    if (mode === "unreadable" || raidConfirmed) return false;
    const at = new Date(now());
    try {
      for (const channel of channels) await snapshots.write(guildId, channel.channelId, channel.entries, at);
      await snapshots.removeOtherChannels(guildId, channels.map(channel => channel.channelId));
      return true;
    } catch (error: unknown) {
      deps.logger("WARN", "WEBHOOK_GUARD", "Baseline-ul webhook al serverului nu a putut fi salvat", {
        guildId,
        error: errorMessage(error)
      });
      return false;
    }
  }

  async function channelsToReview(guildId: string, channels: readonly WebhookBaselineChannel[]): Promise<string[]> {
    const recorded = new Map((await snapshots.list(guildId)).map(record => [record.channelId, record.entries]));
    return channels.flatMap(({ channelId, entries }) => {
      const known = recorded.get(channelId);
      return known && diffWebhooks(known, entries).length === 0 ? [] : [channelId];
    });
  }

  function reviewMissedChanges(channel: WebhookGuardChannel): Promise<WebhookGuardOutcome> {
    return inOrder(`${channel.guildId}:${channel.channelId}`, async () => {
      if (!await snapshots.read(channel.guildId, channel.channelId)) await snapshots.write(channel.guildId, channel.channelId, [], new Date(now()));
      return reviewWebhooks(channel);
    });
  }

  return { handleWebhookUpdate, handleChannelCreate, captureGuildBaseline, channelsToReview, reviewMissedChanges };
}

export interface WebhookGuardRuntime<TChannel = never> {
  handleWebhookUpdate: (channel: TChannel) => Promise<void>;
  handleChannelCreate: (channel: TChannel) => Promise<void>;
  captureBaseline: (guildId: string) => Promise<boolean>;
  reviewMissedChanges: (guildId: string, since: number) => Promise<boolean>;
}
