"use strict";

import {
  buildAdminCommandAccessScope,
  resolveAdminCommandAccessForScope,
  type AdminCommandAccessConfig
} from "./adminCommandAccessScope.js";
import { isOwnerOnlyCommandPath, isRouterAdminCommandPath, isSensitiveCommandPath } from "./commandAccessManifest.js";
import { isSensitiveUserAllowed } from "./adminAccessPolicy.js";
import { loadAdminAccessDoc as loadAdminAccessDocFromModel } from "./adminAccessRepository.js";
import type {
  AdminCommandGuardContext,
  AdminGuardInteraction,
  GuildAdminAccessDoc,
  GuildModelLike
} from "./adminGuardContracts.js";

export function parseIdList(value: string | undefined): string[] {
  return String(value || "").split(",").map(id => id.trim()).filter(Boolean);
}

export function getCommandSubcommand(interaction: AdminGuardInteraction): string {
  try {
    return interaction.options?.getSubcommand?.(false) || "";
  } catch {
    return "";
  }
}

export function getCommandGroup(interaction: AdminGuardInteraction): string {
  try {
    return interaction.options?.getSubcommandGroup?.(false) || "";
  } catch {
    return "";
  }
}

export function commandAuditName(interaction: AdminGuardInteraction): string {
  const parts = [interaction.commandName || "unknown", getCommandGroup(interaction), getCommandSubcommand(interaction)]
    .filter(Boolean);
  return `/${parts.join(" ")}`;
}

export function isAdminProtectedCommand(interaction: AdminGuardInteraction): boolean {
  if (interaction?.isChatInputCommand?.() !== true || typeof interaction.commandName !== "string") return false;
  return isRouterAdminCommandPath(interaction.commandName, getCommandSubcommand(interaction), getCommandGroup(interaction));
}

export function isSensitiveAdminCommand(interaction: AdminGuardInteraction): boolean {
  return isSensitiveCommandPath(interaction.commandName || "", getCommandSubcommand(interaction));
}

export function isOwnerOnlyAdminAccessCommand(interaction: AdminGuardInteraction): boolean {
  return isOwnerOnlyCommandPath(interaction.commandName || "", getCommandSubcommand(interaction));
}

export async function resolveOwnerId(interaction: OwnerCheckInteraction): Promise<string> {
  const guild = interaction.guild;
  if (!guild) return "";
  if (typeof guild.ownerId === "string" && guild.ownerId) return guild.ownerId;
  if (typeof guild.fetchOwner !== "function") return "";
  const owner = await guild.fetchOwner().catch(() => null);
  return owner?.id || owner?.user?.id || "";
}

export type OwnerCheckInteraction = {
  guild?: {
    id?: string;
    ownerId?: string | null;
    fetchOwner?: () => Promise<{ id?: string; user?: { id?: string } | null } | null>;
  } | null;
  user?: { id?: string } | null;
  globalAccessCodeAuthorized?: boolean;
};

export async function isGuildOwner(interaction: OwnerCheckInteraction): Promise<boolean> {
  const userId = interaction.user?.id || "";
  return Boolean(userId && (await resolveOwnerId(interaction)) === userId);
}

export async function isGuildOwnerOrGlobalCode(interaction: OwnerCheckInteraction): Promise<boolean> {
  if (interaction.globalAccessCodeAuthorized === true) return true;
  return isGuildOwner(interaction);
}

export function hasSensitiveUserAccess(
  interaction: AdminGuardInteraction,
  env?: { BOT_SENSITIVE_USER_IDS?: readonly string[] }
): boolean {
  const allowlist = env?.BOT_SENSITIVE_USER_IDS ?? parseIdList(process.env.BOT_SENSITIVE_USER_IDS);
  return isSensitiveUserAllowed(allowlist, interaction.user?.id || "");
}

export function guildIdOf(interaction: AdminGuardInteraction): string {
  return typeof interaction.guild?.id === "string" ? interaction.guild.id : "";
}

export function usableGuildModel(model: GuildModelLike | null | undefined): GuildModelLike | null {
  if (!model) return null;
  return typeof model.db?.readyState === "number" && model.db.readyState !== 1 ? null : model;
}

export function canUseGuildModel(model: GuildModelLike | null | undefined): boolean {
  return usableGuildModel(model) !== null;
}

export async function loadAdminAccessDoc(
  target: AdminCommandGuardContext | null | undefined,
  guildId: string
): Promise<GuildAdminAccessDoc | null> {
  const model = usableGuildModel(target?.GuildModel);
  if (!model) return null;
  return loadAdminAccessDocFromModel(model, guildId);
}

export async function loadAdminCommandAccessConfig(
  target: AdminCommandGuardContext | null | undefined,
  guildId: string,
  interaction?: AdminGuardInteraction
): Promise<AdminCommandAccessConfig | null> {
  const doc = await loadAdminAccessDoc(target, guildId);
  return interaction ? resolveAdminCommandAccessForScope(doc, buildAdminCommandAccessScope(interaction)) : doc?.adminCommandAccess || null;
}
