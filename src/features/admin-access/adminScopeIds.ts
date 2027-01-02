"use strict";

import type { CommandRoleScope } from "../command-catalog/commandPaths.js";
import { COMMAND_HELP_ENTRIES } from "../command-help/commandHelpCatalog.js";
import { canonicalAdminCommandAccessScope } from "./adminCommandAccessScope.js";
import adminCommandRouterGuard from "./adminCommandRouterGuard.js";

type ScopeProbeInteraction = {
  isChatInputCommand: () => boolean;
  commandName: string;
  guild: { id: string };
  options: {
    getSubcommand: (required?: boolean) => string | null;
    getSubcommandGroup: (required?: boolean) => string | null;
  };
};

export type AdminScopeId = CommandRoleScope;


function probeInteractionFromPath(commandPath: string): ScopeProbeInteraction {
  const tokens = commandPath.replace(/^\/+/, "").trim().split(/\s+/).filter(Boolean);
  const grouped = tokens.length >= 3;
  return {
    isChatInputCommand: () => true,
    commandName: tokens[0] || "",
    guild: { id: "scope-catalog" },
    options: {
      getSubcommand: () => grouped ? tokens[2] || "" : tokens[1] || "",
      getSubcommandGroup: () => grouped ? tokens[1] || null : null
    }
  };
}

export function isSettableAdminCommandPath(commandPath: string): boolean {
  const probe = probeInteractionFromPath(commandPath);
  return adminCommandRouterGuard.isAdminProtectedCommand(probe)
    && !adminCommandRouterGuard.isOwnerOnlyAdminAccessCommand(probe);
}

export function listSettableAdminScopePaths(): string[] {
  return COMMAND_HELP_ENTRIES
    .filter(entry => isSettableAdminCommandPath(entry.command))
    .map(entry => entry.command);
}

const ADMIN_SCOPE_ID_SET: ReadonlySet<string> = new Set<string>([
  "global",
  ...listSettableAdminScopePaths().map(path => canonicalAdminCommandAccessScope(path))
]);

export function isAdminScopeId(value: string): value is AdminScopeId {
  return ADMIN_SCOPE_ID_SET.has(value);
}

export const GLOBAL_ADMIN_SCOPE_ID = "global" satisfies AdminScopeId;

export function parseAdminScopeId(value: string | null | undefined): AdminScopeId | null {
  const raw = String(value ?? "").trim();
  if (raw.startsWith("/") && !isSettableAdminCommandPath(raw)) return null;
  const canonical = canonicalAdminCommandAccessScope(raw);
  return isAdminScopeId(canonical) ? canonical : null;
}
