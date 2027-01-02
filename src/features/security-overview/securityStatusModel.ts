"use strict";

import type { ProtectionSubcommand } from "../command-catalog/securitySubcommands.js";
import type { RaidStage } from "../anti-raid/antiRaidIncidentTypes.js";
import { RAID_STAGE_LABELS } from "../anti-raid/raidStateLabels.js";
import { MODERATION_GUARD_TYPES } from "../moderation-guard/moderationGuardDecision.js";
import { describeChannelSource, resolveProtectionChannel } from "../protection-settings/securityChannelResolution.js";

import type { ProtectionEnabledField } from "../protection-settings/protectionSettingsRepository.js";
import type { GuildSettingsLike } from "../protection-settings/securitySettingsContracts.js";
import { type DeferredText, msg, tr, translated } from "../../shared/language/botLanguage.js";

type ProtectionState = "pornit" | "oprit" | "incomplet" | "degradat";

export interface ProtectionStatus {
  key: string;
  label: string;
  state: ProtectionState;
  gaps: string[];
  channelNote?: string | null;
}

export interface SecurityStatusInput {
  settings: GuildSettingsLike | null;
  readinessGaps: Readonly<Record<string, readonly string[]>>;
  activeApprovals: number;
  degradedResources: number;
  ownerInterventionOperations: number;
  raidStage: RaidStage | null;
}

export interface SecurityStatusReport {
  protections: ProtectionStatus[];
  subprotections: ProtectionStatus[];
  activeApprovals: number;
  degradedResources: number;
  ownerInterventionOperations: number;
  raidStage: RaidStage | null;
}

const PROTECTIONS: ReadonlyArray<{ key: ProtectionSubcommand; label: string | DeferredText; enabled: ProtectionEnabledField }> = [
  { key: "new-account-alerts", label: msg("Alerte cont nou"), enabled: "newAccountAlertsEnabled" },
  { key: "threat-protection", label: msg("Protectie amenintari"), enabled: "threatProtectionEnabled" },
  { key: "moderation-guard", label: "Moderation guard", enabled: "moderationGuardEnabled" },
  { key: "anti-raid", label: "Anti-raid", enabled: "antiRaidEnabled" },
  { key: "anti-raid-dry-run", label: msg("Anti-raid (testare)"), enabled: "antiRaidDryRunEnabled" },
  { key: "ad-protection", label: msg("Protectie reclame"), enabled: "adProtectionEnabled" }
];

const SUBPROTECTION_LABELS: Readonly<Record<(typeof MODERATION_GUARD_TYPES)[number], string | DeferredText>> = {
  "bot-add": msg("Adaugare boti"),
  "permission-grant": msg("Acordare de permisiuni"),
  "moderation-mass": msg("Moderare in masa"),
  "webhook": msg("Webhook-uri"),
  "server-structure": msg("Structura serverului"),
  "protected-resource-change": msg("Resurse protejate")
};

const STATE_LABELS: Record<ProtectionState, DeferredText> = {
  pornit: msg("pornit"),
  oprit: msg("oprit"),
  incomplet: msg("incomplet"),
  degradat: msg("degradat")
};

function stateFor(enabled: boolean, channelSet: boolean, gaps: readonly string[]): ProtectionState {
  if (!enabled) return "oprit";
  if (!channelSet) return "incomplet";
  return gaps.length > 0 ? "degradat" : "pornit";
}

export function buildSecurityStatus(input: SecurityStatusInput): SecurityStatusReport {
  const settings = input.settings;

  const protections = PROTECTIONS.map(entry => {
    const enabled = settings?.[entry.enabled] === true;
    const channelSet = resolveProtectionChannel(entry.key, settings) !== null;
    const source = describeChannelSource(entry.key, settings);
    const gaps = [...(input.readinessGaps[entry.key] ?? [])];
    return { key: entry.key, label: translated(entry.label), state: stateFor(enabled, channelSet, gaps), gaps, channelNote: source };
  });

  const guardEnabled = settings?.moderationGuardEnabled === true;
  const guardChannel = resolveProtectionChannel("moderation-guard", settings) !== null;
  const guardGaps = [...(input.readinessGaps["moderation-guard"] ?? [])];

  const subprotections = MODERATION_GUARD_TYPES.map(type => {
    const gaps = [...(input.readinessGaps[type] ?? guardGaps)];
    return {
      key: type,
      label: translated(SUBPROTECTION_LABELS[type]),
      state: stateFor(guardEnabled, guardChannel, gaps),
      gaps
    };
  });

  return {
    protections,
    subprotections,
    activeApprovals: input.activeApprovals,
    degradedResources: input.degradedResources,
    ownerInterventionOperations: input.ownerInterventionOperations,
    raidStage: input.raidStage
  };
}

export function renderSecurityStatus(report: SecurityStatusReport): string {
  const line = (entry: ProtectionStatus): string => {
    const gaps = entry.gaps.length > 0 ? tr` (lipseste: ${entry.gaps.join(", ")})` : "";
    const note = entry.channelNote ? ` - ${entry.channelNote}` : "";
    return `- ${entry.label}: **${STATE_LABELS[entry.state]}**${gaps}${note}`;
  };

  const lines = [tr`**Protectii**`, ...report.protections.map(line), "", tr`**Subprotectii moderation-guard**`, ...report.subprotections.map(line), ""];

  lines.push(tr`Aprobari active: ${report.activeApprovals}`);
  if (report.degradedResources > 0) lines.push(tr`Resurse protejate degradate: ${report.degradedResources}`);
  if (report.ownerInterventionOperations > 0) {
    lines.push(tr`Operatiuni de restaurare care cer interventia ownerului: ${report.ownerInterventionOperations}`);
  }
  lines.push(report.raidStage ? tr`Incident anti-raid activ, etapa: ${RAID_STAGE_LABELS[report.raidStage]}` : tr`Niciun incident anti-raid activ.`);

  return lines.join("\n");
}
