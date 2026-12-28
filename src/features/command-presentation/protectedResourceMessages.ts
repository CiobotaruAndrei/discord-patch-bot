"use strict";

import type { ProtectedResourceRecord } from "../command-security/guards/protectedResourceTypes.js";
import { type DeferredText, msg, tr } from "../../shared/language/botLanguage.js";

const TYPE_LABELS: Record<string, DeferredText> = {
  channel: msg("Canal"),
  category: msg("Categorie"),
  role: msg("Rol")
};

function timestamp(value: Date | null): string {
  return value ? new Date(value).toISOString().replace("T", " ").slice(0, 16) : "-";
}

function displayProtectedResource(record: ProtectedResourceRecord): string {
  const lines = [
    `**${TYPE_LABELS[record.type] ?? record.type}** \`${record.resourceId}\` — ${record.snapshot.name || tr`(fara nume salvat)`}`,
    tr`Snapshot: ${timestamp(record.snapshotAt)}; overwrite-uri salvate: ${record.snapshot.overwrites.length}`,
    tr`Stare: ${record.degraded ? tr`degradata` : tr`protectie completa`}; prevenire aplicata: ${record.preventionApplied ? tr`da` : tr`nu`}`
  ];
  if (record.degraded && record.degradedReasons.length > 0) {
    lines.push(...record.degradedReasons.map(reason => `  - ${reason}`));
  }
  if (record.lastRestoredAt) {
    lines.push(tr`Ultima restaurare: ${timestamp(record.lastRestoredAt)}${record.recreatedFromId ? tr` (recreata din \`${record.recreatedFromId}\`)` : ""}`);
  }
  if (record.ownerInterventionAt) {
    lines.push(tr`Interventia ownerului ceruta: ${timestamp(record.ownerInterventionAt)} (autorul ultimei modificari nu a putut fi sanctionat complet)`);
  }
  return lines.join("\n");
}

function orderProtectedResources(records: readonly ProtectedResourceRecord[]): ProtectedResourceRecord[] {
  return [...records].sort((left, right) => {
    if (left.degraded !== right.degraded) return left.degraded ? -1 : 1;
    if (left.type !== right.type) return left.type.localeCompare(right.type);
    return new Date(left.addedAt).getTime() - new Date(right.addedAt).getTime();
  });
}

export function protectedResourceLines(records: readonly ProtectedResourceRecord[]): string[] {
  if (records.length === 0) return [];
  const degraded = records.filter(record => record.degraded).length;
  const header = degraded > 0
    ? tr`Resurse protejate: ${records.length}, dintre care **${degraded} degraded** (protectia preventiva nu poate fi garantata).`
    : tr`Resurse protejate: ${records.length}. Toate au protectie completa.`;
  return [header, ...orderProtectedResources(records).map(displayProtectedResource)];
}
