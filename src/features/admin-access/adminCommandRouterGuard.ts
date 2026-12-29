"use strict";

import { handledCommandErrorOf } from "./commandOutcome.js";
import { buildAdminCommandAccessScope, resolveAdminCommandAccessForScope } from "./adminCommandAccessScope.js";
import { decideAdminAccess, decideSensitiveAccess } from "./adminAccessPolicy.js";
import type { AdminAccessPolicyFacts } from "./adminAccessPolicy.js";
import {
  guildIdOf,
  isAdminProtectedCommand,
  isGuildOwner,
  isOwnerOnlyAdminAccessCommand,
  isSensitiveAdminCommand,
  loadAdminAccessDoc,
  parseIdList
} from "./adminAccessResolver.js";
import { promptGlobalAccessCode } from "./globalAccessCodeModal.js";
import { recordAdminAudit } from "./adminAuditRecorder.js";
import type {
  AccessCodeContext,
  AdminCommandGuardContext,
  AdminCommandGuardDeps,
  AdminGuardInteraction,
  AdminGuardPayload,
  DefaultRequireGuildAdmin,
  NextInteractionHandler
} from "./adminGuardContracts.js";

import { MessageFlags } from "discord.js";

import defaultRequireGuildAdminModule from "./adminPermissionGuard.js";
import { msg, translated } from "../../shared/language/botLanguage.js";
import { failureText } from "../../shared/commandReply.js";
const defaultRequireGuildAdmin: DefaultRequireGuildAdmin = defaultRequireGuildAdminModule;
const ADMIN_OUTSIDE_GUILD_MESSAGE = msg("Comenzile administrative sunt disponibile doar pe servere, nu in mesaje directe.");
const ADMIN_SENSITIVE_USER_MESSAGE = msg("Acces refuzat.");

async function rejectOutsideGuild(interaction: AdminGuardInteraction): Promise<void> {
  const payload: AdminGuardPayload = { content: failureText(translated(ADMIN_OUTSIDE_GUILD_MESSAGE)), flags: MessageFlags.Ephemeral };
  if ((interaction.deferred || interaction.replied) && typeof interaction.followUp === "function") {
    await interaction.followUp(payload);
    return;
  }
  if (typeof interaction.reply === "function") await interaction.reply(payload);
}

async function rejectSensitiveUser(interaction: AdminGuardInteraction): Promise<void> {
  const payload: AdminGuardPayload = { content: translated(ADMIN_SENSITIVE_USER_MESSAGE), flags: MessageFlags.Ephemeral };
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

async function requireGuildAdminWithConfiguredAccess(
  target: AccessCodeContext,
  interaction: AdminGuardInteraction
): Promise<boolean> {
  if (interaction.globalAccessCodeAuthorized === true) return true;
  const decision = decideAdminAccess(await gatherAdminAccessFacts(target, interaction));
  if (decision.outcome === "allow") return true;
  if (decision.outcome === "needs-global-code") return (await promptGlobalAccessCode(target, interaction)) !== null;
  return false;
}

function createAdminCommandGuard(
  deps: AdminCommandGuardDeps = { requireGuildAdmin: defaultRequireGuildAdmin },
  target?: AdminCommandGuardContext
) {
  async function handleAdminProtectedCommand<I extends AdminGuardInteraction, G>(
    interaction: I,
    games: readonly G[],
    next?: NextInteractionHandler<I, G>
  ): Promise<unknown> {
    if (!interaction.guild) {
      await rejectOutsideGuild(interaction);
      return undefined;
    }
    if (!(await deps.requireGuildAdmin(interaction))) {
      await recordAdminAudit(target, interaction, "Access denied.");
      return undefined;
    }
    const sensitiveDecision = decideSensitiveAccess({
      sensitiveCommand: isSensitiveAdminCommand(interaction),
      allowlist: target?.env?.BOT_SENSITIVE_USER_IDS ?? parseIdList(process.env.BOT_SENSITIVE_USER_IDS),
      userId: interaction.user?.id || ""
    });
    if (sensitiveDecision.blocked) {
      await rejectSensitiveUser(interaction);
      await recordAdminAudit(target, interaction, "Access denied.");
      return undefined;
    }
    if (typeof next === "function") {
      try {
        const result = await next(interaction, games);
        const commandError = handledCommandErrorOf(result);
        if (commandError) {
          await recordAdminAudit(target, interaction, commandError.refused ? "Command refused." : "Command error.", commandError.reason);
        } else {
          await recordAdminAudit(target, interaction, "Access granted.");
        }
        return result;
      } catch (err: unknown) {
        await recordAdminAudit(target, interaction, "Error.", String(err instanceof Error ? err.message : err));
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
  isOwnerOnlyAdminAccessCommand,
  isGuildOwner,
  promptGlobalAccessCode,
  requireGuildAdminWithConfiguredAccess
});

export default adminCommandRouterGuardModule;
