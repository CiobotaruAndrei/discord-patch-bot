"use strict";

import { isDeepStrictEqual } from "node:util";

import type { ConfigBackupRecord } from "../../admin-records/adminRecordsTypes.js";
import type { GuildConfigurationSettings, GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import { clampJoinedList } from "../../command-presentation/discordListLimit.js";
import { chosenSetting } from "../chosenSettings.js";
import { buildConfigSnapshot, CONFIG_BACKUP_KEYS } from "../configBackupRepository.js";
import type { BackupResourceRestorePlan } from "../backupResourceRestorePlan.js";
import { formatUserReference } from "../../../shared/discordText.js";
import { type DeferredText, msg, tr } from "../../../shared/language/botLanguage.js";

const RESOURCE_FIELDS: Array<{ key: keyof GuildConfigurationSettings; label: DeferredText; kind: "canal" | "rol" }> = [
  { key: "notificationChannelId", label: msg("canal update-uri"), kind: "canal" },
  { key: "discountChannelId", label: msg("canal reduceri"), kind: "canal" },
  { key: "youtubeNotificationChannelId", label: msg("canal YouTube"), kind: "canal" },
  { key: "adminAlertChannelId", label: msg("canal alerte admin"), kind: "canal" },
  { key: "notificationRoleId", label: msg("rol update-uri"), kind: "rol" },
  { key: "discountRoleId", label: msg("rol reduceri"), kind: "rol" }
];

function formatDate(value: Date | string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return tr`data necunoscuta`;
  return `<t:${Math.floor(date.getTime() / 1000)}:f>`;
}

export function renderBackupList(backups: ConfigBackupRecord[]): string {
  if (!backups.length) return tr`Nu exista backup-uri salvate pentru acest server.`;
  const lines = backups.map(backup => tr`- \`${backup.name}\` creat de ${formatUserReference(backup.createdBy || "")} la ${formatDate(backup.createdAt)}`);
  return lines.join("\n");
}

function hasMeaningfulValue(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

function renderPlannedResources(plan: BackupResourceRestorePlan): string {
  const lines: string[] = [];
  for (const entry of plan.present) {
    const mention = entry.kind === "channel" ? `<#${entry.oldId}>` : `<@&${entry.oldId}>`;
    lines.push(tr`REFOLOSITA: ${mention} pentru ${entry.references.map(reference => `\`${reference.path}\``).join(", ")}`);
  }
  for (const entry of plan.missing) {
    lines.push(tr`DE CREAT: ${entry.kind === "channel" ? tr`canal` : tr`rol`} \`${entry.createName}\` pentru ${entry.references.map(reference => `\`${reference.path}\``).join(", ")}`);
  }
  for (const entry of plan.invalid) {
    lines.push(tr`IMPOSIBIL: \`${entry.path}\` - ${entry.reason}`);
  }
  return lines.length > 0 ? lines.join("\n") : tr`backup-ul nu contine canale sau roluri configurate`;
}

export function renderBackupPreview(
  backup: ConfigBackupRecord,
  current: GuildSettings | null,
  resourcePlan?: BackupResourceRestorePlan
): string {
  const snapshot = buildConfigSnapshot(backup.snapshot);
  const currentSnapshot = buildConfigSnapshot(current);
  const changed: string[] = [];
  for (const key of CONFIG_BACKUP_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(snapshot, key)) continue;
    if (!isDeepStrictEqual(chosenSetting(key, currentSnapshot[key]), chosenSetting(key, snapshot[key]))) changed.push(key);
  }
  const cleared: string[] = [];
  for (const key of CONFIG_BACKUP_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(snapshot, key) && hasMeaningfulValue(currentSnapshot[key])) cleared.push(key);
  }
  const resourceLines = RESOURCE_FIELDS.flatMap(field => {
    const value = snapshot[field.key];
    if (typeof value !== "string" || !value) return [];
    const mention = field.kind === "canal" ? `<#${value}>` : `<@&${value}>`;
    return [`${field.label}: ${mention}`];
  });
  const changedText = changed.length ? clampJoinedList(changed.map(key => `\`${key}\``), 1000, { separator: ", " }) : tr`nicio diferenta detectata fata de configuratia curenta`;
  const clearedText = cleared.length ? clampJoinedList(cleared.map(key => `\`${key}\``), 1000, { separator: ", " }) : tr`niciuna`;
  const resources = resourcePlan
    ? renderPlannedResources(resourcePlan)
    : resourceLines.length ? resourceLines.join("\n") : tr`backup-ul nu contine canale sau roluri configurate`;
  return [
    `Preview backup \`${backup.name}\`:`,
    tr`Setari care se vor restaura: ${changedText}`,
    tr`Setari care se vor STERGE (exista acum, dar lipsesc din backup): ${clearedText}`,
    "",
    tr`Canale si roluri referite de backup:`,
    resources,
    "",
    tr`Load-ul inlocuieste configuratia botului cu cea din backup: cheile prezente se seteaza, cele lipsa se curata, iar resursele Discord lipsa sunt create si remapate automat. Preview-ul nu modifica serverul.`
  ].join("\n");
}
