"use strict";

import { displayAdminCommandAccessScope, findAdminCommandAccessScopeConflicts, listScopedAdminCommandAccess, readAdminCommandAccessForScope } from "../adminCommandAccessScope.js";
import { type AdminCommandAccessByCommand } from "../../guild-config/adminAccessSettingsTypes.js";
import { dateOrNull } from "../../../shared/unknownValues.js";
import { listSettableAdminScopePaths } from "../adminScopeIds.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { discordTime } from "../../../shared/discordMoment.js";

type AdminAccessMode = "role" | "role-or-higher";

export type GuildAdminAccessDoc = {
  adminCommandAccess?: {
    mode?: AdminAccessMode | null;
    roleId?: string | null;
    updatedBy?: string | null;
    updatedAt?: Date | string | null;
  } | null;
  adminCommandAccessByCommand?: AdminCommandAccessByCommand | null;
};

export function labelMode(mode: string | null | undefined): string {
  return mode === "role-or-higher" ? tr`rol sau rol mai mare` : tr`rol exact`;
}

export function normalizeMode(value: string | null): AdminAccessMode | null {
  if (value === "role" || value === "role-or-higher") return value;
  if (value === "exact") return "role";
  if (value === "or-higher") return "role-or-higher";
  return null;
}

export function formatCurrentAccess(scope: string, access: GuildAdminAccessDoc["adminCommandAccess"]): string {
  const scopeText = displayAdminCommandAccessScope(scope);
  if (!access?.roleId || !access.mode) {
    return tr`Acces admin pentru ${scopeText}: implicit. Pana ownerul seteaza o regula de rol, comenzile admin raman disponibile prin \`Administrator\` sau codul global de acces.`;
  }
  const changedAt = dateOrNull(access.updatedAt);
  const updatedAt = changedAt ? tr`\nActualizat la: ${discordTime(changedAt, "f")}` : "";
  const updatedBy = access.updatedBy ? tr`\nActualizat de: <@${access.updatedBy}>` : "";
  return tr`Acces admin pentru ${scopeText}: ${labelMode(access.mode)} pentru <@&${access.roleId}>.${updatedBy}${updatedAt}`;
}

export function formatAccessList(doc: GuildAdminAccessDoc | null, scopePaths: readonly string[] = listSettableAdminScopePaths()): string {
  const lines = [formatCurrentAccess("global", doc?.adminCommandAccess || null)];
  const dedicatedLines: string[] = [];
  const fallbackScopes: string[] = [];
  const seen = new Set<string>();
  for (const path of scopePaths) {
    const label = displayAdminCommandAccessScope(path);
    if (seen.has(label)) continue;
    seen.add(label);
    const dedicated = readAdminCommandAccessForScope(doc?.adminCommandAccessByCommand, path);
    if (dedicated?.roleId && dedicated.mode) {
      dedicatedLines.push(tr`- ${label}: ${labelMode(dedicated.mode)} pentru <@&${dedicated.roleId}>`);
    } else {
      fallbackScopes.push(label);
    }
  }
  const extraLines: string[] = [];
  for (const [scope, access] of listScopedAdminCommandAccess(doc?.adminCommandAccessByCommand)) {
    const label = displayAdminCommandAccessScope(scope);
    if (seen.has(label) || !access?.roleId || !access.mode) continue;
    seen.add(label);
    extraLines.push(tr`- ${label}: ${labelMode(access.mode)} pentru <@&${access.roleId}> (in afara catalogului admin curent - nu se aplica, poti sterge regula)`);
  }
  const catalogParts = [tr`**Catalog complet de comenzi admin** (fiecare foloseste o regula dedicata sau fallback-ul global):`];
  if (dedicatedLines.length) catalogParts.push([tr`Reguli dedicate:`, ...dedicatedLines].join("\n"));
  if (fallbackScopes.length) catalogParts.push(tr`Folosesc fallback-ul global (${fallbackScopes.length}): ${fallbackScopes.join(", ")}`);
  if (extraLines.length) catalogParts.push([tr`Reguli in afara catalogului:`, ...extraLines].join("\n"));
  lines.push(catalogParts.join("\n"));
  const conflicts = findAdminCommandAccessScopeConflicts(doc?.adminCommandAccessByCommand);
  if (conflicts.length) {
    const conflictLines = conflicts.map(conflict =>
      tr`- ${displayAdminCommandAccessScope(conflict.scope)}: chei vechi diferite ${conflict.keys.map(key => `\`${key}\``).join(", ")}. Ruleaza din nou \`/set admin-command-access\` pe acest modul ca sa unifici regula (regula noua le inlocuieste).`
    );
    lines.push([tr`:warning: **Reguli in conflict** (chei vechi \`start:\`/\`stop:\` cu roluri diferite pentru acelasi modul, altfel ascunse la listare):`, ...conflictLines].join("\n"));
  }
  return lines.join("\n\n");
}

export function formatScopedAccess(doc: GuildAdminAccessDoc | null, scope: string): string {
  const exact = readAdminCommandAccessForScope(doc?.adminCommandAccessByCommand, scope);
  if (exact) return formatCurrentAccess(scope, exact);
  const fallback = doc?.adminCommandAccess || null;
  if (fallback) {
    return tr`${displayAdminCommandAccessScope(scope)} nu are regula dedicata si foloseste fallback-ul global.\n\n${formatCurrentAccess("global", fallback)}`;
  }
  return formatCurrentAccess(scope, null);
}
