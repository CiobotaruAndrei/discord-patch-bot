"use strict";

import { isOwnerOnlyCommandPath, isRouterAdminCommandPath, isSensitiveCommandPath } from "./commandAccessManifest.js";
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

function getCommandSubcommand(interaction: AdminGuardInteraction): string {
  try {
    return interaction.options?.getSubcommand?.(false) || "";
  } catch {
    return "";
  }
}

function getCommandGroup(interaction: AdminGuardInteraction): string {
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

async function resolveOwnerId(interaction: OwnerCheckInteraction): Promise<string> {
  const guild = interaction.guild;
  if (!guild) return "";
  if (typeof guild.ownerId === "string" && guild.ownerId) return guild.ownerId;
  if (typeof guild.fetchOwner !== "function") return "";
  const owner = await guild.fetchOwner().catch(() => null);
  return owner?.id || owner?.user?.id || "";
}

type OwnerCheckInteraction = {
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
export function guildIdOf(interaction: AdminGuardInteraction): string {
  return typeof interaction.guild?.id === "string" ? interaction.guild.id : "";
}

function usableGuildModel(model: GuildModelLike | null | undefined): GuildModelLike | null {
  if (!model) return null;
  return typeof model.db?.readyState === "number" && model.db.readyState !== 1 ? null : model;
}
export async function loadAdminAccessDoc(
  target: AdminCommandGuardContext | null | undefined,
  guildId: string
): Promise<GuildAdminAccessDoc | null> {
  const model = usableGuildModel(target?.GuildModel);
  if (!model) return null;
  return loadAdminAccessDocFromModel(model, guildId);
}
