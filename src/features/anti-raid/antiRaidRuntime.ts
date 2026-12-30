"use strict";

import { createFailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { ANTI_RAID_THRESHOLD_KEYS } from "./antiRaidThresholds.js";
import { createRaidDetector, signalsFromMessage, structureSignal } from "./antiRaidDetection.js";

import type { StructureSurface } from "./antiRaidDetection.js";
import { createRaidIncidentRepository } from "./antiRaidIncidentRepository.js";
import { createRaidIntervention } from "./antiRaidIntervention.js";
import { createBaselineRefreshSchedule } from "./baselineRefreshSchedule.js";
import { createGuildInterventionQueue } from "./guildInterventionQueue.js";
import { raidConfirmed } from "./antiRaidIncidentTypes.js";
import { DEFAULT_ANTI_RAID_THRESHOLDS, readThresholds } from "./antiRaidThresholds.js";

import { trustedRaidBotIds, type TrustedRaidBotSettings } from "./trustedRaidBots.js";
import type { RaidIncidentModelLike } from "./antiRaidIncidentRepository.js";
import type { InterventionStep, RaidGuildPort } from "./antiRaidIntervention.js";
import type { RaidIncidentRecord } from "./antiRaidIncidentTypes.js";
import type { AntiRaidThresholds } from "./antiRaidThresholds.js";
import type { MessageObservation, RaidDetector } from "./antiRaidDetection.js";
import { tr } from "../../shared/language/botLanguage.js";
import type { GuildLanguageRunner } from "../../shared/language/guildLanguage.js";

interface AntiRaidRuntimeDeps {
  RaidIncidentModel: RaidIncidentModelLike;
  readGuildSettings: (guildId: string) => Promise<(TrustedRaidBotSettings & { antiRaidThresholds?: Record<string, unknown> | null; antiRaidAlertChannelId?: string | null; antiRaidEnabled?: boolean; antiRaidDryRunEnabled?: boolean }) | null>;
  guildLanguages: Pick<GuildLanguageRunner, "runLoaded">;
  guildIds?: () => readonly string[];
  isGuildOwner?: (guildId: string, actorId: string) => Promise<boolean>;
  consumeStructureApproval?: (guildId: string, actorId: string, resourceId: string, action: string) => Promise<boolean>;
  resolveGuild: (guildId: string) => Promise<RaidGuildPort | null>;
  logger?: LoggerFunction;
  now?: () => number;
}

interface StructureChangeInput {
  surface?: StructureSurface;
  action?: string;
  approvalChecked?: boolean;
}

export type ObserveOutcome =
  | { kind: "ignored" }
  | { kind: "quiet" }
  | { kind: "unrecorded" }
  | { kind: "existing"; incidentId: string }
  | { kind: "opened"; incidentId: string; reason: string; participants: string[] };

const DETECTOR_IDLE_MS = 10 * 60_000;
const NO_INCIDENT_REUSE_MS = 2_000;
const UNRECORDED_RAID_ALERT_COOLDOWN_MS = 10 * 60_000;
const MAX_TRACKED_CREATIONS = 500;
const MAX_LISTED_MENTIONS = 20;

interface StructureCreation {
  actorId: string;
  resourceId: string;
  surface: StructureSurface;
  at: number;
}

interface SimulationReport {
  incidentId: string;
  channelIds: Set<string>;
  userIds: Set<string>;
}

function listedMentions(ids: readonly string[], sign: "#" | "@"): string {
  const shown = ids.slice(0, MAX_LISTED_MENTIONS).map(id => `<${sign}${id}>`).join(", ");
  return ids.length > MAX_LISTED_MENTIONS ? tr`${shown} si inca ${ids.length - MAX_LISTED_MENTIONS}` : shown;
}

export function createAntiRaidRuntime(deps: AntiRaidRuntimeDeps) {
  const failures = createFailureLog(deps.logger, "ANTI_RAID");
  const incidents = createRaidIncidentRepository(deps.RaidIncidentModel);
  const now = deps.now ?? timeNow;
  const baselines = createBaselineRefreshSchedule(now);
  const detectors = new Map<string, { detector: RaidDetector; thresholds: AntiRaidThresholds; touchedAt: number }>();

  const intervention = createRaidIntervention({
    RaidIncidentModel: deps.RaidIncidentModel,
    thresholds: guildId => thresholdsFor(guildId),
    failures,
    now
  });

  async function thresholdsFor(guildId: string): Promise<AntiRaidThresholds> {
    const settings = await deps.readGuildSettings(guildId).catch(failures.instead("readGuildSettings", null, guildId));
    return readThresholds(settings?.antiRaidThresholds);
  }

  async function dryRunFor(guildId: string): Promise<boolean> {
    const settings = await deps.readGuildSettings(guildId).catch(failures.instead("readGuildSettings", null, guildId));
    return settings?.antiRaidDryRunEnabled === true && settings.antiRaidEnabled !== true;
  }

  async function activeForCurrentMode(guildId: string): Promise<RaidIncidentRecord | null> {
    const active = await incidents.active(guildId).catch(failures.instead("incidents.active", null, guildId));
    if (!active?.dryRun || await dryRunFor(guildId)) return active;
    await incidents.resolveDryRuns(guildId, new Date(now())).catch(failures.instead("incidents.resolveDryRuns", [], guildId));
    reportedSimulations.delete(guildId);
    return incidents.active(guildId).catch(failures.instead("incidents.active", null, guildId));
  }

  async function moduleActive(guildId: string): Promise<boolean> {
    const settings = await deps.readGuildSettings(guildId).catch(failures.instead("readGuildSettings", null, guildId));
    return settings?.antiRaidEnabled === true || settings?.antiRaidDryRunEnabled === true;
  }

  async function trustedBots(guildId: string): Promise<readonly string[]> {
    return trustedRaidBotIds(await deps.readGuildSettings(guildId).catch(failures.instead("readGuildSettings", null, guildId)));
  }

  async function isTrustedBot(guildId: string, actorId: string): Promise<boolean> {
    return (await trustedBots(guildId)).includes(actorId);
  }

  function sameThresholds(left: AntiRaidThresholds, right: AntiRaidThresholds): boolean {
    return ANTI_RAID_THRESHOLD_KEYS.every(key => left[key] === right[key]);
  }

  function pruneDetectors(keepGuildId?: string): void {
    const cutoff = now() - DETECTOR_IDLE_MS;
    for (const [guildId, entry] of detectors) {
      if (entry.touchedAt < cutoff) {
        detectors.delete(guildId);
        noIncidentUntil.delete(guildId);
        if (guildId !== keepGuildId) {
          botActors.delete(guildId);
          creations.delete(guildId);
        }
      }
    }
  }

  async function detectorFor(guildId: string): Promise<RaidDetector> {
    pruneDetectors(guildId);
    const thresholds = await thresholdsFor(guildId).catch(failures.instead("thresholdsFor", DEFAULT_ANTI_RAID_THRESHOLDS, guildId));
    const existing = detectors.get(guildId);
    if (existing && sameThresholds(existing.thresholds, thresholds)) {
      existing.touchedAt = now();
      existing.detector.forgetActors(await trustedBots(guildId));
      return existing.detector;
    }
    const detector = createRaidDetector({ thresholds });
    detectors.set(guildId, { detector, thresholds, touchedAt: now() });
    return detector;
  }

  async function isRaidConfirmed(guildId: string): Promise<boolean> {
    const incident = await incidents.active(guildId).catch(failures.instead("incidents.active", null, guildId));
    return incident !== null && raidConfirmed(incident.stage);
  }

  async function reportSimulation(guild: RaidGuildPort, steps: readonly InterventionStep[]): Promise<void> {
    for (const step of steps) {
      if (step.kind === "dry-run-finished") reportedSimulations.delete(guild.id);
      if (step.kind !== "dry-run") continue;
      const previous = reportedSimulations.get(guild.id);
      const report = previous?.incidentId === step.incidentId
        ? previous
        : { incidentId: step.incidentId, channelIds: new Set<string>(), userIds: new Set<string>() };
      const channels = step.wouldLock.filter(channelId => !report.channelIds.has(channelId));
      const users = step.wouldSanction.filter(userId => !report.userIds.has(userId));
      if (channels.length === 0 && users.length === 0) continue;
      const parts = [
        channels.length > 0 ? tr`ar bloca ${listedMentions(channels, "#")}` : "",
        users.length > 0 ? tr`ar sanctiona ${listedMentions(users, "@")}` : ""
      ].filter(Boolean).join(tr` si `);
      const sent = await guild
        .publish(tr`Anti-raid ${step.incidentId} (simulare): botul ${parts}. Nicio actiune reala nu a fost aplicata.`)
        .then(() => true, failures.instead("guild.publish", false, guild.id));
      if (!sent) continue;
      for (const channelId of channels) report.channelIds.add(channelId);
      for (const userId of users) report.userIds.add(userId);
      reportedSimulations.set(guild.id, report);
    }
  }

  const runIntervention = createGuildInterventionQueue(async (guildId, channelIds) => {
    const guild = await deps.resolveGuild(guildId).catch(failures.instead("resolveGuild", null, guildId));
    if (!guild) {
      deps.logger?.("WARN", "ANTI_RAID", "Serverul nu a putut fi rezolvat pentru interventie", { guildId });
      return;
    }
    const steps = await intervention.advanceIncident(guild, channelIds).catch((error): InterventionStep[] => {
      deps.logger?.("ERROR", "ANTI_RAID", "Interventia a esuat", {
        guildId,
        error: error instanceof Error ? error.message : String(error)
      });
      return [];
    });
    await reportSimulation(guild, steps);
    await intervention.markContained(guildId).catch(failures.instead("intervention.markContained", false, guildId));
  });

  const noIncidentUntil = new Map<string, number>();
  const unrecordedRaidAlertedAt = new Map<string, number>();
  const botActors = new Map<string, Set<string>>();
  const reportedSimulations = new Map<string, SimulationReport>();
  const creations = new Map<string, StructureCreation[]>();

  function rememberCreation(guildId: string, creation: StructureCreation, windowMs: number): void {
    const recent = (creations.get(guildId) ?? []).filter(entry => creation.at - entry.at <= windowMs);
    creations.set(guildId, [...recent, creation].slice(-MAX_TRACKED_CREATIONS));
  }

  async function recordCreations(guildId: string, incidentId: string, actorIds: readonly string[]): Promise<void> {
    const known = creations.get(guildId) ?? [];
    const responsible = known.filter(entry => actorIds.includes(entry.actorId));
    creations.set(guildId, known.filter(entry => !responsible.includes(entry)));
    const unsaved: StructureCreation[] = [];
    for (const entry of responsible) {
      await incidents.recordRaidResource(incidentId, entry.surface, entry.resourceId).catch((error: unknown) => {
        unsaved.push(entry);
        failures.note("incidents.recordRaidResource", error, guildId);
      });
    }
    if (unsaved.length > 0) creations.set(guildId, [...unsaved, ...creations.get(guildId) ?? []].slice(-MAX_TRACKED_CREATIONS));
  }

  function rememberActor(guildId: string, actorId: string, bot: boolean): void {
    if (!bot) return;
    const known = botActors.get(guildId);
    if (known) known.add(actorId); else botActors.set(guildId, new Set([actorId]));
  }

  async function reportUnrecordedRaid(guildId: string, reason: string, actorIds: readonly string[]): Promise<ObserveOutcome> {
    if (now() - (unrecordedRaidAlertedAt.get(guildId) ?? Number.NEGATIVE_INFINITY) < UNRECORDED_RAID_ALERT_COOLDOWN_MS) return { kind: "unrecorded" };
    unrecordedRaidAlertedAt.set(guildId, now());
    deps.logger?.("ERROR", "ANTI_RAID", "Raid detectat, dar incidentul nu a putut fi salvat; interventia nu a pornit", { guildId, reason });
    const guild = await deps.resolveGuild(guildId).catch(failures.instead("resolveGuild", null, guildId));
    const alerted = guild ? await guild.alertOwner([
      tr`ATENTIE: detectorul anti-raid vede un raid (${reason}), dar baza de date nu a salvat incidentul, deci blocarea si sanctiunile automate nu au pornit.`,
      actorIds.length > 0 ? tr`Implicati: ${listedMentions(actorIds, "@")}.` : "",
      tr`Intervino manual. Botul reincearca automat la urmatorul semnal.`
    ].filter(Boolean).join(" ")).then(() => true, failures.instead("guild.alertOwner", false, guildId)) : false;
    if (!alerted) unrecordedRaidAlertedAt.delete(guildId);
    return { kind: "unrecorded" };
  }

  function isBotActor(guildId: string, actorId: string): boolean {
    return botActors.get(guildId)?.has(actorId) === true;
  }

  async function freezeBaselineFor(guildId: string): Promise<void> {
    const guild = await deps.resolveGuild(guildId).catch(failures.instead("resolveGuild", null, guildId));
    if (!guild?.freezeStructureBaseline) return;
    await guild.freezeStructureBaseline().catch(failures.instead("guild.freezeStructureBaseline", undefined, guildId));
  }

  async function registerParticipants(guildId: string, incidentId: string, actorIds: readonly string[]): Promise<void> {
    for (const actorId of actorIds) {
      if (await isTrustedBot(guildId, actorId)) continue;
      await incidents.addParticipant(incidentId, actorId, isBotActor(guildId, actorId), new Date(now())).catch(failures.instead("incidents.addParticipant", false, guildId));
    }
    await recordCreations(guildId, incidentId, actorIds);
  }

  async function touchIfAssociated(
    incident: { _id: string; participants: readonly { userId: string }[] },
    actorId: string,
    responsibleActorIds: readonly string[]
  ): Promise<void> {
    const associated = responsibleActorIds.includes(actorId)
      || incident.participants.some(entry => entry.userId === actorId);
    if (!associated) return;
    await incidents.touch(incident._id, new Date(now())).catch(failures.instead("incidents.touch", false));
  }

  async function observeMessage(guildId: string, observation: MessageObservation): Promise<ObserveOutcome> {
    if (!observation.actorId) return { kind: "ignored" };
    if (!await moduleActive(guildId)) return { kind: "ignored" };
    if (await deps.isGuildOwner?.(guildId, observation.actorId).catch(failures.instead("isGuildOwner", false, guildId))) return { kind: "ignored" };
    if (await isTrustedBot(guildId, observation.actorId)) return { kind: "ignored" };

    rememberActor(guildId, observation.actorId, observation.bot);
    const detector = await detectorFor(guildId);
    const verdict = detector.observeAll(signalsFromMessage(observation), observation.at);
    if (!verdict.triggered && now() < (noIncidentUntil.get(guildId) ?? 0)) return { kind: "quiet" };

    const active = await activeForCurrentMode(guildId);
    if (active) {
      await touchIfAssociated(active, observation.actorId, verdict.actorIds);
      if (verdict.triggered) {
        await registerParticipants(guildId, active._id, verdict.actorIds);
        await runIntervention(guildId, verdict.channelIds);
      }
      return { kind: "existing", incidentId: active._id };
    }

    if (!verdict.triggered) {
      noIncidentUntil.set(guildId, now() + NO_INCIDENT_REUSE_MS);
      return { kind: "quiet" };
    }
    noIncidentUntil.delete(guildId);

    const incident = await incidents.open(
      { guildId, triggerReason: verdict.reason, dryRun: await dryRunFor(guildId) },
      new Date(now())
    ).catch(failures.instead("incidents.open", null, guildId));
    if (!incident) {
      const existing = await incidents.active(guildId).catch(failures.instead("incidents.active", null, guildId));
      if (!existing) return reportUnrecordedRaid(guildId, verdict.reason, verdict.actorIds);
      await touchIfAssociated(existing, observation.actorId, verdict.actorIds);
      await registerParticipants(guildId, existing._id, verdict.actorIds);
      await runIntervention(guildId, verdict.channelIds);
      return { kind: "existing", incidentId: existing._id };
    }
    await freezeBaselineFor(guildId);

    await registerParticipants(guildId, incident._id, verdict.actorIds);
    await runIntervention(guildId, verdict.channelIds);
    return { kind: "opened", incidentId: incident._id, reason: verdict.reason, participants: [...verdict.actorIds] };
  }

  async function observeStructureChange(
    guildId: string,
    resourceId: string,
    actor?: { id: string; bot: boolean } | null,
    change: StructureChangeInput = {}
  ): Promise<ObserveOutcome> {
    if (!actor?.id || !await moduleActive(guildId)) return { kind: "ignored" };
    const { id: actorId, bot } = actor;

    if (deps.isGuildOwner && await deps.isGuildOwner(guildId, actorId).catch(failures.instead("isGuildOwner", false, guildId))) return { kind: "ignored" };
    if (await isTrustedBot(guildId, actorId)) return { kind: "ignored" };
    if (deps.consumeStructureApproval && change.approvalChecked !== true) {
      const approved = await deps
        .consumeStructureApproval(guildId, actorId, resourceId, change.action ?? "create")
        .catch(failures.instead("consumeStructureApproval", false, guildId));
      if (approved) return { kind: "ignored" };
    }

    rememberActor(guildId, actorId, bot);
    const detector = await detectorFor(guildId);
    const surface = change.surface ?? "channel";
    const verdict = detector.observe(structureSignal(actorId, bot, resourceId, now(), surface));
    if ((change.action ?? "create") === "create") {
      const { structureWindowMs } = await thresholdsFor(guildId);
      rememberCreation(guildId, { actorId, resourceId, surface, at: now() }, structureWindowMs);
    }
    if (!verdict.triggered) {
      const running = await activeForCurrentMode(guildId);
      if (running) {
        await touchIfAssociated(running, actorId, []);
        if (running.participants.some(entry => entry.userId === actorId)) await recordCreations(guildId, running._id, [actorId]);
      }
      return running ? { kind: "existing", incidentId: running._id } : { kind: "quiet" };
    }

    const active = await activeForCurrentMode(guildId);
    if (active) await touchIfAssociated(active, actorId, verdict.actorIds);
    let openedNew = false;
    let incident = active;
    if (!incident) {
      const created = await incidents.open(
        { guildId, triggerReason: verdict.reason, dryRun: await dryRunFor(guildId) },
        new Date(now())
      ).catch(failures.instead("incidents.open", null, guildId));
      if (created) {
        incident = created;
        openedNew = true;
      } else {
        const concurrent = await incidents.active(guildId).catch(failures.instead("incidents.active", null, guildId));
        if (!concurrent) return reportUnrecordedRaid(guildId, verdict.reason, verdict.actorIds);
        await touchIfAssociated(concurrent, actorId, verdict.actorIds);
        incident = concurrent;
      }
    }
    if (openedNew) await freezeBaselineFor(guildId);

    await registerParticipants(guildId, incident._id, verdict.actorIds);
    await runIntervention(guildId, verdict.channelIds);
    return openedNew
      ? { kind: "opened", incidentId: incident._id, reason: verdict.reason, participants: [...verdict.actorIds] }
      : { kind: "existing", incidentId: incident._id };
  }

  async function observeBotJoin(guildId: string, botId: string): Promise<ObserveOutcome> {
    if (!await moduleActive(guildId)) return { kind: "ignored" };
    if (await isTrustedBot(guildId, botId)) return { kind: "ignored" };
    const active = await activeForCurrentMode(guildId);
    if (!active || !raidConfirmed(active.stage)) return { kind: "quiet" };

    rememberActor(guildId, botId, true);
    await incidents.addParticipant(active._id, botId, true, new Date(now())).catch(failures.instead("incidents.addParticipant", false, guildId));
    await sanctionBotAdder(guildId, botId, active._id, active.dryRun === true);
    await runIntervention(guildId, []);
    return { kind: "existing", incidentId: active._id };
  }

  async function sanctionBotAdder(guildId: string, botId: string, incidentId: string, dryRun: boolean): Promise<void> {
    if (dryRun) return;
    const guild = await deps.resolveGuild(guildId).catch(failures.instead("resolveGuild", null, guildId));
    if (!guild?.findBotAdder) return;
    const adderId = await guild.findBotAdder(botId).catch(failures.instead("guild.findBotAdder", null, guildId));
    if (!adderId || adderId === botId) return;
    if (await deps.isGuildOwner?.(guildId, adderId).catch(failures.instead("isGuildOwner", false, guildId))) return;

    rememberActor(guildId, adderId, false);
    const added = await incidents.addParticipant(incidentId, adderId, false, new Date(now())).catch(failures.instead("incidents.addParticipant", false, guildId));
    if (!added) return;

    const reason = tr`Anti-raid ${incidentId}: a adaugat un bot in timpul unui raid confirmat`;
    const plan = guild.stripElevatedRoles
      ? await guild.stripElevatedRoles(adderId, reason).catch(failures.instead("guild.stripElevatedRoles", null, guildId))
      : null;

    const outcome = plan === null
      ? tr`Rolurile nu au putut fi verificate; verificare manuala necesara.`
      : plan.removed.length === 0 && plan.blocked.length === 0
        ? tr`Autorul nu avea roluri cu permisiuni ridicate.`
        : [
          plan.removed.length > 0 ? tr`Roluri eliminate: ${plan.removed.join(", ")}.` : "",
          plan.blocked.length > 0 ? tr`Roluri care NU au putut fi eliminate: ${plan.blocked.join(", ")}.` : ""
        ].filter(Boolean).join(" ");

    await guild.publish(
      tr`Anti-raid ${incidentId}: <@${adderId}> a adaugat botul <@${botId}> in timpul raidului. Botul primeste ban. ${outcome}`
    ).catch(failures.instead("guild.publish", undefined, guildId));
  }

  async function tick(guildId: string): Promise<ObserveOutcome> {
    const active = await incidents.active(guildId).catch(failures.instead("incidents.active", null, guildId));
    if (!active) return { kind: "quiet" };
    await runIntervention(guildId, []);
    return { kind: "existing", incidentId: active._id };
  }

  async function sweep(): Promise<string[]> {
    const guildIds = await incidents.activeGuildIds().catch(failures.instead("incidents.activeGuildIds", []));
    const driven: string[] = [];
    for (const guildId of guildIds) {
      const outcome = await deps.guildLanguages.runLoaded(guildId, () => tick(guildId)).catch(failures.instead("guildLanguages.runLoaded", { kind: "quiet" as const }, guildId));
      if (outcome.kind === "existing") driven.push(guildId);
    }
    await refreshBaselines();
    await liftExpiredMutes().catch(error => {
      deps.logger?.("ERROR", "ANTI_RAID", "Ridicarea mute-urilor expirate a esuat", {
        error: error instanceof Error ? error.message : String(error)
      });
    });
    return driven;
  }

  async function refreshBaselines(): Promise<void> {
    const guildIds = deps.guildIds?.() ?? [];
    baselines.forgetServersOutside(guildIds);
    for (const guildId of guildIds.filter(id => baselines.due(id))) {
      const startedAt = now();
      const settings = await deps.readGuildSettings(guildId).catch(failures.instead("readGuildSettings", null, guildId));
      if (settings && settings.antiRaidEnabled !== true) baselines.refreshed(guildId, startedAt);
      if (settings?.antiRaidEnabled !== true || await incidents.active(guildId).catch(failures.instead("incidents.active", "unreadable", guildId))) continue;
      const guild = await deps.resolveGuild(guildId).catch(failures.instead("resolveGuild", null, guildId));
      const refreshed = await guild?.releaseStructureBaseline?.(new Date(startedAt)).catch(failures.instead("guild.releaseStructureBaseline", false, guildId));
      if (refreshed === true) baselines.refreshed(guildId, startedAt);
    }
  }

  async function liftExpiredMutes(): Promise<void> {
    for (const mute of await incidents.expiredMutes(new Date(now()))) {
      const guild = await deps.resolveGuild(mute.guildId).catch(failures.instead("resolveGuild", null));
      if (guild) await deps.guildLanguages.runLoaded(mute.guildId, () => intervention.liftExpiredMute(guild, mute));
    }
  }

  async function escalateActor(guildId: string, actorId: string, surface: string): Promise<boolean> {
    const active = await incidents.active(guildId).catch(failures.instead("incidents.active", null, guildId));
    if (!active || !raidConfirmed(active.stage)) return false;
    if (await isTrustedBot(guildId, actorId)) return false;
    rememberActor(guildId, actorId, false);
    const added = await incidents.addParticipant(active._id, actorId, false, new Date(now())).catch(failures.instead("incidents.addParticipant", false, guildId));
    if (!added) return false;
    const guild = await deps.resolveGuild(guildId).catch(failures.instead("resolveGuild", null, guildId));
    await guild?.publish(
      tr`Anti-raid ${active._id}: <@${actorId}> a incercat o modificare administrativa (${surface}) in timpul raidului. Modificarea a fost revenita si autorul intra in incident.`
    ).catch(failures.instead("guild.publish", undefined, guildId));
    await runIntervention(guildId, []);
    return true;
  }

  async function observeRaidWebhook(guildId: string, webhookId: string): Promise<boolean> {
    const active = await incidents.active(guildId).catch(failures.instead("incidents.active", null, guildId));
    if (!active || !raidConfirmed(active.stage)) return false;
    return incidents.recordRaidWebhook(active._id, webhookId).catch(failures.instead("incidents.recordRaidWebhook", false, guildId));
  }

  async function captureBaseline(guildId: string): Promise<boolean> {
    const guild = await deps.resolveGuild(guildId).catch(failures.instead("resolveGuild", null, guildId));
    if (!guild?.refreshStructureBaseline) return false;
    const refreshed = await guild.refreshStructureBaseline().catch(failures.instead("guild.refreshStructureBaseline", false, guildId));
    return refreshed === true;
  }

  return {
    captureBaseline,
    noteStructureChange: baselines.changed,
    observeMessage,
    observeStructureChange,
    observeBotJoin,
    observeRaidWebhook,
    escalateActor,
    tick,
    sweep,
    isRaidConfirmed
  };
}

export type AntiRaidRuntime = ReturnType<typeof createAntiRaidRuntime>;
