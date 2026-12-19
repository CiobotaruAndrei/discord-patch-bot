"use strict";

import { handledCommandErrorOf } from "./commandOutcome.js";
import { buildAdminCommandAccessScope, resolveAdminCommandAccessForScope } from "./adminCommandAccessScope.js";
import { decideAdminAccess, decideSensitiveAccess } from "./adminAccessPolicy.js";
import type { AdminAccessPolicyFacts } from "./adminAccessPolicy.js";
import {
  guildIdOf,
  hasSensitiveUserAccess,
  isAdminProtectedCommand,
  isGuildOwner,
  isOwnerOnlyAdminAccessCommand,
  isSensitiveAdminCommand,
  loadAdminAccessDoc,
  loadAdminCommandAccessConfig,
  parseIdList
} from "./adminAccessResolver.js";
import { promptGlobalAccessCode } from "./globalAccessCodeModal.js";
import { recordAdminAudit } from "./adminAuditRecorder.js";
import type {
  AdminCommandGuardContext,
  AdminCommandGuardDeps,
  AdminGuardGameConfig,
  AdminGuardInteraction,
  AdminGuardPayload,
  DefaultRequireGuildAdmin,
  NextInteractionHandler
} from "./adminGuardContracts.js";

import { MessageFlags } from "discord.js";

import defaultRequireGuildAdminModule from "./adminPermissionGuard.js";
const defaultRequireGuildAdmin = defaultRequireGuildAdminModule as DefaultRequireGuildAdmin;
const ADMIN_OUTSIDE_GUILD_MESSAGE = "Eroare: Comenzile administrative sunt disponibile doar pe servere, nu in mesaje directe.";
const ADMIN_SENSITIVE_USER_MESSAGE = "Access denied.";

async function rejectOutsideGuild(interaction: AdminGuardInteraction): Promise<void> {
  const payload: AdminGuardPayload = { content: ADMIN_OUTSIDE_GUILD_MESSAGE, flags: MessageFlags.Ephemeral };
  if ((interaction.deferred || interaction.replied) && typeof interaction.followUp === "function") {
    await interaction.followUp(payload);
    return;
  }
  if (typeof interaction.reply === "function") await interaction.reply(payload);
}

async function rejectSensitiveUser(interaction: AdminGuardInteraction): Promise<void> {
  const payload: AdminGuardPayload = { content: ADMIN_SENSITIVE_USER_MESSAGE, flags: MessageFlags.Ephemeral };
  if ((interaction.deferred || interaction.replied) && typeof interaction.followUp === "function") {
    await interaction.followUp(payload);
    return;
  }
  if (typeof interaction.reply === "function") await interaction.reply(payload);
}

async function gatherAdminAccessFacts(
  target: AdminCommandGuardContext,
  interaction: AdminGuardInteraction
): Promise<AdminAccessPolicyFacts> {
  const ownerOnlyCommand = isOwnerOnlyAdminAccessCommand(interaction);
  const isOwner = ownerOnlyCommand ? await isGuildOwner(interaction) : false;
  const isDiscordAdmin = defaultRequireGuildAdmin.isGuildAdmin(interaction);
  let configuredRoleMatches = false;
  if (!isDiscordAdmin && !(ownerOnlyCommand && isOwner)) {
    const guildId = guildIdOf(interaction);
    const accessDoc = guildId ? await loadAdminAccessDoc(target, guildId).catch(() => null) : null;
    const accessConfig = resolveAdminCommandAccessForScope(accessDoc, buildAdminCommandAccessScope(interaction));
    configuredRoleMatches = defaultRequireGuildAdmin.hasConfiguredAdminRole(interaction, accessConfig);
  }
  return {
    inGuild: Boolean(interaction.guild),
    ownerOnlyCommand,
    isGuildOwner: isOwner,
    isDiscordAdmin,
    configuredRoleMatches
  };
}

async function authorizeGuildAdminWithConfiguredAccess(
  target: AdminCommandGuardContext,
  interaction: AdminGuardInteraction
): Promise<AdminGuardInteraction | null> {
  if (interaction.globalAccessCodeAuthorized === true) return interaction;
  const decision = decideAdminAccess(await gatherAdminAccessFacts(target, interaction));
  if (decision.outcome === "allow") return interaction;
  if (decision.outcome === "needs-global-code") return promptGlobalAccessCode(target, interaction);
  return null;
}

async function requireGuildAdminWithConfiguredAccess(
  target: AdminCommandGuardContext,
  interaction: AdminGuardInteraction
): Promise<boolean> {
  return Boolean(await authorizeGuildAdminWithConfiguredAccess(target, interaction));
}

function createAdminCommandGuard(
  deps: AdminCommandGuardDeps = { requireGuildAdmin: defaultRequireGuildAdmin },
  target?: AdminCommandGuardContext
) {
  async function handleAdminProtectedCommand(
    interaction: AdminGuardInteraction,
    games: readonly AdminGuardGameConfig[],
    next?: NextInteractionHandler
  ): Promise<unknown> {
    if (!interaction.guild) {
      await rejectOutsideGuild(interaction);
      return undefined;
    }
    const authorizedInteraction = deps.authorizeGuildAdmin
      ? await deps.authorizeGuildAdmin(interaction)
      : await deps.requireGuildAdmin(interaction) ? interaction : null;
    if (!authorizedInteraction) {
      await recordAdminAudit(target, interaction, "Access denied.");
      return undefined;
    }
    const sensitiveDecision = decideSensitiveAccess({
      sensitiveCommand: isSensitiveAdminCommand(authorizedInteraction),
      allowlist: target?.env?.BOT_SENSITIVE_USER_IDS ?? parseIdList(process.env.BOT_SENSITIVE_USER_IDS),
      userId: authorizedInteraction.user?.id || ""
    });
    if (sensitiveDecision.blocked) {
      await rejectSensitiveUser(authorizedInteraction);
      await recordAdminAudit(target, authorizedInteraction, "Access denied.");
      return undefined;
    }
    if (typeof next === "function") {
      try {
        const result = await next(authorizedInteraction, games);
        const commandError = handledCommandErrorOf(result);
        if (commandError) {
          await recordAdminAudit(target, authorizedInteraction, "Command error.", commandError.reason);
        } else {
          await recordAdminAudit(target, authorizedInteraction, "Access granted.");
        }
        return result;
      } catch (err: unknown) {
        await recordAdminAudit(target, authorizedInteraction, "Error.", String(err instanceof Error ? err.message : err));
        throw err;
      }
    }
    return undefined;
  }

  return { handleAdminProtectedCommand };
}

const adminCommandRouterGuardModule = Object.freeze({
  createAdminCommandGuard,
  isAdminProtectedCommand,
  isSensitiveAdminCommand,
  hasSensitiveUserAccess,
  isOwnerOnlyAdminAccessCommand,
  isGuildOwner,
  loadAdminCommandAccessConfig,
  loadAdminAccessDoc,
  promptGlobalAccessCode,
  requireGuildAdminWithConfiguredAccess,
  authorizeGuildAdminWithConfiguredAccess
});

export default adminCommandRouterGuardModule;
