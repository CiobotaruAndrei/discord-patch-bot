"use strict";

import { type FailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import { waitFor } from "../../shared/wait.js";
import { errorMessage, isTemporaryDiscordError } from "../../shared/errors.js";
import { createRaidIncidentRepository } from "./antiRaidIncidentRepository.js";
import {
  lockdownOverdue,
  nextSanctionStep,
  participantSettled,
  coordinatedRaid,
  sanctionsStoppedFor,
  safetyPeriodElapsed
} from "./antiRaidIncidentTypes.js";

import type { ExpiredMute, RaidIncidentModelLike } from "./antiRaidIncidentRepository.js";
import type { LockedChannelAccess, RaidIncidentRecord, RaidParticipant, SanctionStep } from "./antiRaidIncidentTypes.js";
import { longestDetectionWindowMs, type AntiRaidThresholds } from "./antiRaidThresholds.js";
import { tr } from "../../shared/language/botLanguage.js";

export interface SanctionOutcome {
  applied: boolean;
  retryable: boolean;
  temporary?: boolean;
  error: string | null;
}

export interface PurgeOutcome {
  deleted: number;
  unreachable: number;
  unscanned?: readonly { channelId: string; pagesScanned: number }[];
  interrupted?: number;
}

export interface ChannelLockResult {
  locked: boolean;
  previousSendMessages: boolean | null;
  previousAccess?: LockedChannelAccess | null;
}

export interface RaidGuildPort {
  id: string;
  lockChannel: (channelId: string) => Promise<ChannelLockResult>;
  unlockChannel: (channelId: string, previousSendMessages: boolean | null, previousAccess?: LockedChannelAccess | null) => Promise<boolean>;
  liftMute?: (userId: string, reason: string) => Promise<boolean>;
  applySanction: (userId: string, step: SanctionStep, durationMs: number, reason: string) => Promise<SanctionOutcome>;
  purgeMessages: (
    channelIds: readonly string[],
    userIds: readonly string[],
    webhookIds: readonly string[],
    since: number
  ) => Promise<PurgeOutcome>;
  publish: (body: string) => Promise<unknown>;
  alertOwner: (body: string) => Promise<unknown>;
  findBotAdder?: (botId: string) => Promise<string | null>;
  stripElevatedRoles?: (userId: string, reason: string) => Promise<{ removed: string[]; blocked: string[] }>;
  captureStructureSnapshot?: (incidentId: string, incidentStartedAt: Date) => Promise<unknown>;
  freezeStructureBaseline?: () => Promise<unknown>;
  refreshStructureBaseline?: () => Promise<unknown>;
  releaseStructureBaseline?: (frozenBefore?: Date) => Promise<unknown>;
  restoreStructure?: (incidentId: string, incidentStartedAt: Date) => Promise<{ complete: boolean; blocked: number }>;
}

interface InterventionDeps {
  RaidIncidentModel: RaidIncidentModelLike;
  thresholds: (guildId: string) => Promise<AntiRaidThresholds>;
  failures: FailureLog;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  retryAttempts?: number;
  retryDelayMs?: number;
}

const DEFAULT_RETRY_ATTEMPTS = 3;
const MUTE_LIFT_RETRY_MS = 60 * 60_000;
const MUTE_LIFT_ALERT_MS = 24 * 60 * 60_000;
const DEFAULT_RETRY_DELAY_MS = 500;

export type InterventionStep =
  | { kind: "no-incident" }
  | { kind: "dry-run"; incidentId: string; wouldLock: string[]; wouldSanction: string[] }
  | { kind: "dry-run-finished"; incidentId: string; closed: number }
  | { kind: "locked"; incidentId: string; channelIds: string[] }
  | { kind: "sanctioned"; incidentId: string; userId: string; step: SanctionStep; applied: boolean }
  | { kind: "escalation-exhausted"; incidentId: string; userId: string }
  | { kind: "cleaned"; incidentId: string; deleted: number; unreachable: number }
  | { kind: "restored"; incidentId: string; channelIds: string[] }
  | { kind: "waiting"; incidentId: string; remainingMs: number }
  | { kind: "closed-by-owner"; incidentId: string }
  | { kind: "lockdown-overdue"; incidentId: string };

function pendingChannels(incident: RaidIncidentRecord, step: InterventionStep): string {
  const restored = step.kind === "restored" ? new Set(step.channelIds) : new Set<string>();
  const pending = incident.lockedChannels.filter(entry => !entry.restoredAt && !restored.has(entry.channelId));
  return pending.length > 0 ? pending.map(entry => `<#${entry.channelId}>`).join(", ") : tr`niciunul blocat`;
}

export function createRaidIntervention(deps: InterventionDeps) {
  const { failures } = deps;
  const incidents = createRaidIncidentRepository(deps.RaidIncidentModel);
  const now = deps.now ?? timeNow;
  const wait = deps.wait ?? waitFor;
  const retryAttempts = deps.retryAttempts ?? DEFAULT_RETRY_ATTEMPTS;
  const retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const alertedAt = new Map<string, number>();

  async function alertOwnerAtMostEvery(guild: RaidGuildPort, key: string, intervalMs: number, body: string): Promise<void> {
    const moment = now();
    const previous = alertedAt.get(key);
    if (previous !== undefined && moment - previous < intervalMs) return;
    alertedAt.set(key, moment);
    await guild.alertOwner(body).catch((error: unknown) => {
      alertedAt.delete(key);
      failures.note("guild.alertOwner", error, guild.id);
    });
  }

  function forgetAlerts(incidentId: string): void {
    for (const key of [...alertedAt.keys()]) {
      if (key.startsWith(`${incidentId}:`) && !key.startsWith(`${incidentId}:mute:`)) alertedAt.delete(key);
    }
  }

  async function announce(incidentId: string, send: () => Promise<unknown>): Promise<void> {
    await send().catch(async (error: unknown) => {
      await incidents
        .recordError(incidentId, tr`Anuntul in canalul de alerte a esuat: ${errorMessage(error)}`, new Date(now()))
        .catch(failures.instead("incidents.recordError", false));
    });
  }

  async function liftExpiredMute(guild: RaidGuildPort, mute: ExpiredMute): Promise<boolean> {
    if (!guild.liftMute) return false;
    const key = `${mute.incidentId}:mute:${mute.userId}`;
    if (await incidents.hasUnexpiredMute(mute.guildId, mute.userId, new Date(now()))) {
      alertedAt.delete(key);
      await incidents.forgetTemporaryMute(mute.incidentId, mute.userId);
      return false;
    }
    const lifted = await guild.liftMute(mute.userId, tr`Anti-raid ${mute.incidentId}: mute-ul a expirat`).catch(failures.instead("guild.liftMute", false, guild.id));
    if (lifted) {
      alertedAt.delete(key);
      return incidents.forgetTemporaryMute(mute.incidentId, mute.userId);
    }
    await incidents.postponeTemporaryMute(mute.incidentId, mute.userId, new Date(now() + MUTE_LIFT_RETRY_MS));
    await alertOwnerAtMostEvery(
      guild,
      key,
      MUTE_LIFT_ALERT_MS,
      tr`Anti-raid ${mute.incidentId}: mute-ul lui <@${mute.userId}> a expirat, dar nu a putut fi ridicat complet (rolul Muted sau mute-ul de voce). Se reincearca automat; verifica rolul botului si permisiunile Manage Roles si Mute Members.`
    ).catch(failures.instead("alertOwnerAtMostEvery", undefined, guild.id));
    return false;
  }

  async function sanctionWithRetry(
    guild: RaidGuildPort,
    userId: string,
    step: SanctionStep,
    durationMs: number,
    reason: string
  ): Promise<SanctionOutcome> {
    let last: SanctionOutcome = { applied: false, retryable: false, error: tr`nicio incercare` };
    for (let attempt = 0; attempt < retryAttempts; attempt += 1) {
      last = await guild.applySanction(userId, step, durationMs, reason).catch(error => ({
        applied: false,
        retryable: false,
        error: errorMessage(error)
      }));
      if (last.applied || !last.retryable) return last;
      await wait(retryDelayMs * (attempt + 1));
    }
    return last;
  }

  async function lockAffectedChannels(
    guild: RaidGuildPort,
    incident: RaidIncidentRecord,
    channelIds: readonly string[],
    repeatAlertMs: number
  ): Promise<InterventionStep> {
    const locked: string[] = [];
    const unrecorded: string[] = [];
    for (const channelId of channelIds) {
      if (incident.lockedChannels.some(entry => entry.channelId === channelId && !entry.restoredAt)) continue;
      const outcome = await guild.lockChannel(channelId).catch(failures.instead<ChannelLockResult>("guild.lockChannel", { locked: false, previousSendMessages: null }, guild.id));
      if (!outcome.locked) {
        await incidents.recordOpenChannel(incident._id, channelId).catch(failures.instead("incidents.recordOpenChannel", false, guild.id));
        await alertOwnerAtMostEvery(
          guild,
          `${incident._id}:open:${channelId}`,
          repeatAlertMs,
          tr`Anti-raid ${incident._id}: canalul <#${channelId}> NU a putut fi blocat si ramane deschis. Verifica permisiunea Manage Channels a botului in acel canal sau blocheaza-l manual.`
        );
        await incidents
          .recordError(incident._id, tr`Lockdown esuat pentru canalul ${channelId}`, new Date(now()))
          .catch(failures.instead("incidents.recordError", false, guild.id));
        continue;
      }
      const recorded = await incidents
        .lockChannel(incident._id, channelId, outcome.previousSendMessages, new Date(now()), outcome.previousAccess ?? null)
        .catch(failures.instead("incidents.lockChannel", false, guild.id));
      if (!recorded) unrecorded.push(channelId);
      locked.push(channelId);
    }

    if (unrecorded.length > 0) {
      await guild.alertOwner(
        tr`Anti-raid ${incident._id}: canalele ${unrecorded.join(", ")} au fost blocate, dar starea lor dinainte NU a putut fi salvata. Deblocarea automata la final nu le va acoperi; verificare manuala necesara.`
      ).catch(failures.instead("guild.alertOwner", undefined, guild.id));
    }

    return { kind: "locked", incidentId: incident._id, channelIds: locked };
  }

  async function sanctionTarget(incident: RaidIncidentRecord, userId: string): Promise<RaidParticipant | null> {
    const fresh = await incidents.read(incident._id).catch(failures.instead("incidents.read", incident, incident.guildId));
    if (!fresh || fresh.stage === "resolved") return null;
    const participant = fresh.participants.find(entry => entry.userId === userId);
    return participant && !sanctionsStoppedFor(fresh, participant) ? participant : null;
  }

  async function sanctionParticipants(
    guild: RaidGuildPort,
    incident: RaidIncidentRecord,
    thresholds: AntiRaidThresholds
  ): Promise<InterventionStep[]> {
    const steps: InterventionStep[] = [];
    for (const known of incident.participants) {
      if (participantSettled(known)) continue;
      try {
        steps.push(...await sanctionParticipant(guild, incident, thresholds, known.userId));
      } catch (error: unknown) {
        await incidents
          .recordError(incident._id, tr`Sanctiunea pentru ${known.userId} nu a putut fi salvata: ${errorMessage(error)}`, new Date(now()))
          .catch(failures.instead("incidents.recordError", false, guild.id));
      }
    }
    return steps;
  }

  async function sanctionParticipant(
    guild: RaidGuildPort,
    incident: RaidIncidentRecord,
    thresholds: AntiRaidThresholds,
    userId: string
  ): Promise<InterventionStep[]> {
    const steps: InterventionStep[] = [];
    const participant = await sanctionTarget(incident, userId);
    if (!participant) return steps;
    const step = nextSanctionStep(participant);
    if (!step) return steps;

    const durationMs = step === "mute"
      ? thresholds.muteDurationMs
      : step === "timeout" ? thresholds.timeoutDurationMs : 0;
    const outcome = await sanctionWithRetry(
      guild,
      participant.userId,
      step,
      durationMs,
      tr`Anti-raid ${incident._id}: participare confirmata la atac`
    );
    if (!outcome.applied && outcome.temporary) {
      await incidents.recordError(
        incident._id,
        tr`Sanctiunea ${step} pentru ${participant.userId} se reincearca: Discord nu raspunde (${outcome.error ?? ""})`,
        new Date(now())
      );
      return [{ kind: "sanctioned", incidentId: incident._id, userId: participant.userId, step, applied: false }];
    }
    if (step === "mute" && outcome.applied) {
      await incidents.rememberTemporaryMute(incident._id, participant.userId, new Date(now() + durationMs));
    }
    await incidents.recordSanction(incident._id, participant.userId, step, outcome.applied, outcome.error, new Date(now()));
    steps.push({ kind: "sanctioned", incidentId: incident._id, userId: participant.userId, step, applied: outcome.applied });

    if (!outcome.applied) {
      const remaining = nextSanctionStep({
        bot: participant.bot,
        appliedSteps: participant.appliedSteps,
        failedSteps: [...participant.failedSteps, step]
      });
      if (!remaining) {
        await incidents.markParticipantFailed(
          incident._id,
          participant.userId,
          outcome.error ?? tr`toate treptele au esuat`,
          new Date(now())
        );
        await announce(incident._id, () => guild.alertOwner(
          tr`Anti-raid ${incident._id}: participantul <@${participant.userId}> nu a putut fi oprit (mute, timeout si ban au esuat). Lockdown-ul ramane activ; e nevoie de interventie manuala.`
        ));
        steps.push({ kind: "escalation-exhausted", incidentId: incident._id, userId: participant.userId });
      }
    }
    return steps;
  }

  async function restore(guild: RaidGuildPort, incident: RaidIncidentRecord): Promise<{ step: InterventionStep; failed: number; interrupted: boolean }> {
    const restored: string[] = [];
    const remaining: string[] = [];
    let failed = 0;
    let interrupted = false;
    const pending = incident.lockedChannels.filter(entry => !entry.restoredAt);
    for (const entry of pending) {
      const done = await guild.unlockChannel(entry.channelId, entry.previousSendMessages, entry.previousAccess).catch((error: unknown) => {
        return isTemporaryDiscordError(error) ? "interrupted" as const : false;
      });
      if (done === true) {
        await incidents.markChannelRestored(incident._id, entry.channelId, new Date(now()));
        restored.push(entry.channelId);
      } else {
        failed += 1;
        remaining.push(tr`deblocare <#${entry.channelId}>`);
        if (done === "interrupted") interrupted = true;
        else await incidents.recordError(incident._id, tr`Restaurarea canalului ${entry.channelId} a esuat`, new Date(now()));
      }
      await incidents.setRestoreProgress(incident._id, (restored.length / pending.length) * 100);
    }
    await incidents.setPendingActions(incident._id, remaining);
    if (pending.length === 0) await incidents.setRestoreProgress(incident._id, 100);
    return { step: { kind: "restored", incidentId: incident._id, channelIds: restored }, failed, interrupted };
  }

  async function reopenForNewParticipants(incident: RaidIncidentRecord, moment: number): Promise<RaidIncidentRecord> {
    if (incident.stage !== "cleanup" && incident.stage !== "recovery") return incident;
    if (incident.sanctionsStoppedAt || incident.closeRequested === true) return incident;
    if (incident.participants.every(entry => participantSettled(entry))) return incident;
    const reopened = await incidents.reopenContainment(incident._id, incident.stage, new Date(moment)).catch(failures.instead("incidents.reopenContainment", false));
    return reopened ? { ...incident, stage: "containment" } : incident;
  }

  async function advanceIncident(guild: RaidGuildPort, channelIds: readonly string[] = []): Promise<InterventionStep[]> {
    const incident = await incidents.active(guild.id);
    if (!incident) return [{ kind: "no-incident" }];

    const thresholds = await deps.thresholds(guild.id);
    const moment = now();

    if (incident.dryRun) {
      if (safetyPeriodElapsed(incident, thresholds.safetyPeriodMs, moment)) {
        const closed = await incidents.resolveDryRuns(guild.id, new Date(moment));
        await announce(incident._id, () => guild.publish(
          tr`Anti-raid ${incident._id}: simularea s-a incheiat dupa perioada de siguranta si a fost inchisa. Nicio actiune reala nu a fost aplicata.`
        ));
        return [{ kind: "dry-run-finished", incidentId: incident._id, closed: closed.length }];
      }
      return [{
        kind: "dry-run",
        incidentId: incident._id,
        wouldLock: [...channelIds],
        wouldSanction: incident.participants.filter(entry => !participantSettled(entry)).map(entry => entry.userId)
      }];
    }

    const steps: InterventionStep[] = [];

    if (incident.stage === "suspected") {
      await incidents.advance(incident._id, "suspected", "confirmed", new Date(moment));
      await announce(incident._id, () => guild.publish(tr`Anti-raid ${incident._id}: raid confirmat. Motiv: ${incident.triggerReason}.`));
    }

    const stored = await incidents.read(incident._id);
    if (!stored) return steps;
    const current = await reopenForNewParticipants(stored, moment);

    if (current.stage === "confirmed" || current.stage === "containment") {
      if (current.stage === "confirmed") {
        if (guild.captureStructureSnapshot) {
          await guild.captureStructureSnapshot(current._id, current.startedAt).catch(failures.instead("guild.captureStructureSnapshot", undefined, guild.id));
        }
        await incidents.advance(current._id, "confirmed", "containment", new Date(moment));
      }
      const lockFirst = coordinatedRaid(current);
      const lockdown = async (): Promise<InterventionStep> => lockAffectedChannels(guild, current, channelIds, thresholds.maxLockdownMs)
        .catch(failures.instead("lockAffectedChannels", { kind: "locked" as const, incidentId: current._id, channelIds: [] }, guild.id));

      if (lockFirst) steps.push(await lockdown());
      steps.push(...await sanctionParticipants(guild, current, thresholds));
      if (!lockFirst) steps.push(await lockdown());

      if (lockdownOverdue(current, thresholds.maxLockdownMs, moment)) {
        await alertOwnerAtMostEvery(
          guild,
          `${current._id}:lockdown`,
          thresholds.maxLockdownMs,
          tr`Anti-raid ${current._id}: lockdown-ul dureaza de peste ${Math.round(thresholds.maxLockdownMs / 60_000)} de minute. E nevoie de decizia ownerului: /anti-raid force-stop confirm:true sau prelungire.`
        );
        steps.push({ kind: "lockdown-overdue", incidentId: current._id });
      }
      return steps;
    }

    if (current.stage !== "resolved") steps.push(...await sanctionParticipants(guild, current, thresholds));

    if (current.stage === "cleanup") {
      const settled = current.participants.filter(entry => participantSettled(entry)).map(entry => entry.userId);
      const purge = await guild
        .purgeMessages(
          [...new Set([...current.lockedChannels.map(entry => entry.channelId), ...(current.openChannelIds ?? [])])],
          settled,
          current.raidWebhookIds ?? [],
          new Date(current.startedAt).getTime() - longestDetectionWindowMs(thresholds)
        )
        .catch(async (error: unknown): Promise<PurgeOutcome> => {
          await announce(current._id, () => guild.alertOwner(
            tr`Anti-raid ${current._id}: mesajele raidului NU au putut fi curatate (${errorMessage(error)}). Verifica manual canalele afectate.`
          ));
          return { deleted: 0, unreachable: 0, unscanned: [] };
        });
      if (purge.interrupted && !safetyPeriodElapsed(current, thresholds.safetyPeriodMs, moment)) {
        return [...steps, { kind: "waiting", incidentId: current._id, remainingMs: 0 }];
      }
      const unscanned = purge.unscanned ?? [];
      if (unscanned.length > 0) {
        await guild.alertOwner(
          tr`Anti-raid ${current._id}: curatarea s-a oprit inainte de inceputul incidentului in ${unscanned.length} canale `
            + `(${unscanned.map(entry => tr`<#${entry.channelId}> dupa ${entry.pagesScanned} pagini`).join(", ")}), `
            + tr`fie la plafonul de siguranta, fie fiindca botul nu are acces (Read Message History, Manage Messages). Verifica manual mesajele ramase.`
        ).catch(failures.instead("guild.alertOwner", undefined, guild.id));
      }
      if (purge.unreachable > 0) {
        await guild.alertOwner(
          tr`Anti-raid ${current._id}: ${purge.unreachable} mesaje ale raidului nu au putut fi sterse automat (Discord nu permite stergerea in masa peste 14 zile). Stergere manuala necesara.`
        ).catch(failures.instead("guild.alertOwner", undefined, guild.id));
      }
      await incidents.advance(current._id, "cleanup", "recovery", new Date(moment));
      steps.push({ kind: "cleaned", incidentId: current._id, deleted: purge.deleted, unreachable: purge.unreachable });
      return steps;
    }

    if (current.stage === "recovery") {
      if (current.closeRequested !== true && !safetyPeriodElapsed(current, thresholds.safetyPeriodMs, moment)) {
        const remainingMs = thresholds.safetyPeriodMs - (moment - new Date(current.lastActivityAt).getTime());
        return [{ kind: "waiting", incidentId: current._id, remainingMs }];
      }
      const restoredOutcome = await restore(guild, current);
      steps.push(restoredOutcome.step);
      const structure = restoredOutcome.interrupted && current.closeRequested !== true
        ? { complete: false, blocked: 0 }
        : guild.restoreStructure
        ? await guild.restoreStructure(current._id, current.startedAt).catch(failures.instead("guild.restoreStructure", { complete: false, blocked: 0 }, guild.id))
        : { complete: true, blocked: 0 };
      const incomplete = restoredOutcome.failed > 0 || !structure.complete;
      if (incomplete) {
        const parts: string[] = [];
        if (restoredOutcome.failed > 0) parts.push(tr`${restoredOutcome.failed} canale blocate`);
        if (!structure.complete) {
          parts.push(structure.blocked > 0
            ? tr`${structure.blocked} operatiuni cer interventia ownerului`
            : tr`structura serverului nu a putut fi refacuta complet inca`);
        }
        if (current.closeRequested === true) {
          await incidents.advance(current._id, "recovery", "resolved", new Date(moment));
          forgetAlerts(current._id);
          if (guild.releaseStructureBaseline) await guild.releaseStructureBaseline().catch(failures.instead("guild.releaseStructureBaseline", undefined, guild.id));
          await announce(current._id, () => guild.publish(
            tr`Anti-raid ${current._id}: incident inchis de proprietar, cu restaurarea incompleta (${parts.join("; ")}). Ce a ramas nu se mai reincearca automat; verifica manual canalele: ${pendingChannels(current, restoredOutcome.step)}.`
          ));
          return [...steps, { kind: "closed-by-owner", incidentId: current._id }];
        }
        await alertOwnerAtMostEvery(
          guild,
          `${current._id}:recovery`,
          thresholds.safetyPeriodMs,
          tr`Anti-raid ${current._id}: restaurarea nu s-a incheiat (${parts.join("; ")}). Incidentul ramane in recovery pana cand sunt rezolvate; dupa verificarea manuala il inchizi cu /anti-raid force-stop confirm:true.`
        );
        return [...steps, { kind: "waiting", incidentId: current._id, remainingMs: 0 }];
      }
      await incidents.advance(current._id, "recovery", "resolved", new Date(moment));
      forgetAlerts(current._id);
      if (guild.releaseStructureBaseline) await guild.releaseStructureBaseline().catch(failures.instead("guild.releaseStructureBaseline", undefined, guild.id));
      await announce(current._id, () => guild.publish(
        tr`Anti-raid ${current._id}: incident inchis. Lockdown-ul a fost ridicat, structura a fost restaurata, iar mute-urile si timeout-urile (pana la expirarea lor), banurile si eliminarile de roluri raman aplicate.`
      ));
      return steps;
    }

    return steps;
  }

  async function markContained(guildId: string): Promise<boolean> {
    const incident = await incidents.active(guildId);
    if (!incident || incident.stage !== "containment") return false;
    if (incident.participants.length === 0) {
      const { safetyPeriodMs } = await deps.thresholds(guildId);
      if (!safetyPeriodElapsed(incident, safetyPeriodMs, now())) return false;
    }
    const unsettled = incident.participants.filter(entry => !participantSettled(entry));
    if (unsettled.length > 0) return false;
    return incidents.advance(incident._id, "containment", "cleanup", new Date(now()));
  }

  return { advanceIncident, liftExpiredMute, markContained };
}
