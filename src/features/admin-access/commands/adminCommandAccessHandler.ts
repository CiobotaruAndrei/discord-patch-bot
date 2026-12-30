"use strict";

import { dateNow, timeNow } from "../../../shared/clock.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type { GuildWriteModel } from "../../guild-config/guildDocumentWrites.js";
import { isCommand, matchesGuildCommand } from "../../command-routing/commandMatch.js";
import type {
  BooleanOption,
  ChatInputInteraction,
  PartialInteractionUserRef,
  RoleOption,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";

import { handledCommandError } from "../commandOutcome.js";
import { loadAdminAccessDoc } from "../adminAccessRepository.js";
import { sendPaginatedEditFlags } from "../../../shared/textPagination.js";
import type { GuildAuditLogModelLike } from "../../admin-records/auditLogRepository.js";
import type { OperationJournalModelLike } from "../../../shared/operationJournalEngine.js";
import type { TransactionRunner } from "../../../shared/transactionPort.js";
import {
  ADMIN_ACCESS_DELETE_KIND,
  ADMIN_ACCESS_SAVE_KIND,
  createOperationJournalRuntime,
  journalResourceVersion,
  OPERATION_PAYLOAD_SCHEMA_VERSION
} from "../../operation-journal/operationJournalRuntime.js";
import {
  buildAdminCommandAccessScopeLookupKeys,
  displayAdminCommandAccessScope,
  normalizeAdminCommandAccessScope,
  readAdminCommandAccessForScope
} from "../adminCommandAccessScope.js";
import {
  formatAccessList,
  formatScopedAccess,
  labelMode,
  normalizeMode,
  type GuildAdminAccessDoc
} from "./adminCommandAccessViews.js";
import { parseAdminScopeId } from "../adminScopeIds.js";
import type { SecurityEnvSlice } from "../adminGuardContracts.js";
import type { AccessCodeAttempts } from "../accessCodeAttempts.js";
import adminCommandRouterGuard from "../adminCommandRouterGuard.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { tr, type TextPerLanguage } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { notice, refusal, success } from "../../../shared/commandReply.js";

type InteractionPayload = string | { content: string; flags?: number };

type DiscordRole = {
  id: string;
  name?: string;
};

type GuildOwnerMember = {
  id?: string;
  user?: { id?: string } | null;
};

type DiscordGuild = {
  id: string;
  ownerId?: string | null;
  fetchOwner?: () => Promise<GuildOwnerMember | null>;
};

type DiscordInteraction = ChatInputInteraction<
  SubcommandOption & RoleOption<DiscordRole> & StringOption & BooleanOption,
  DiscordGuild,
  InteractionPayload
> & {
  user?: PartialInteractionUserRef | null;
  globalAccessCodeAuthorized?: boolean;
};

type GuildFindQuery = {
  lean(): Promise<GuildAdminAccessDoc | null>;
};

type GuildModelLike = GuildWriteModel & {
  findOne(filter: object): GuildFindQuery | Promise<GuildAdminAccessDoc | null>;
};

type AdminCommandAccessDeps = {
  GuildModel: GuildModelLike;
  GuildAuditLogModel: GuildAuditLogModelLike;
  OperationJournalModel: OperationJournalModelLike;
  transactionRunner?: TransactionRunner;
  accessCodeAttempts: AccessCodeAttempts;
  env: SecurityEnvSlice;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: InteractionPayload): Promise<unknown>;
  logger: LoggerFunction;
  MessageFlags: { Ephemeral: number };
  adminAlert?: (kind: string, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string) => Promise<unknown>;
};

type AdminCommandAccessContext = AdminCommandAccessDeps;

async function resolveOwnerId(guild: DiscordGuild): Promise<string> {
  if (typeof guild.ownerId === "string" && guild.ownerId) return guild.ownerId;
  if (typeof guild.fetchOwner !== "function") return "";
  const owner = await guild.fetchOwner().catch(() => null);
  return owner?.id || owner?.user?.id || "";
}

async function isGuildOwner(interaction: DiscordInteraction): Promise<boolean> {
  const userId = interaction.user?.id || "";
  const guild = interaction.guild;
  if (!userId || !guild) return false;
  return (await resolveOwnerId(guild)) === userId;
}

function hasStoredRule(doc: GuildAdminAccessDoc | null, scope: string): boolean {
  return scope === "global"
    ? Boolean(doc?.adminCommandAccess)
    : Boolean(readAdminCommandAccessForScope(doc?.adminCommandAccessByCommand, scope));
}

function readTargetScope(interaction: DiscordInteraction): string {
  return normalizeAdminCommandAccessScope(optionsOf(interaction, "admin-command-access list", "delete admin-command-access").textIfGiven("command"));
}

function createAdminCommandAccessHandler(deps: AdminCommandAccessDeps) {
  const { GuildModel, GuildAuditLogModel, safeDefer, safeEdit, logger, MessageFlags } = deps;
  const operationJournal = createOperationJournalRuntime({
    OperationJournalModel: deps.OperationJournalModel,
    GuildModel,
    GuildAuditLogModel,
    transactionRunner: deps.transactionRunner,
    logger
  });

  function operationKey(interaction: DiscordInteraction, kind: string, scope: string): string {
    return `${kind}:${interaction.guild?.id || "unknown"}:${interaction.id || `${interaction.user?.id || "unknown"}:${timeNow()}`}:${scope}`;
  }

  async function authorizeOwner(interaction: DiscordInteraction): Promise<DiscordInteraction | null> {
    if (await isGuildOwner(interaction)) return interaction;
    if (interaction.globalAccessCodeAuthorized === true) return interaction;
    return adminCommandRouterGuard.promptGlobalAccessCode({
      GuildModel,
      GuildAuditLogModel,
      accessCodeAttempts: deps.accessCodeAttempts,
      env: deps.env,
      adminAlert: deps.adminAlert
    }, interaction);
  }

  async function handleSet(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const options = optionsOf(interaction, "set admin-command-access");
    const role = options.role("role");
    const mode = normalizeMode(options.text("mode"));
    const scope = parseAdminScopeId(options.textIfGiven("command"));
    if (!role?.id) throw refusal(tr`trebuie sa alegi un rol valid.`);
    if (!mode) throw refusal(tr`mode accepta doar \`role\` sau \`role-or-higher\`.`);
    if (!scope) {
      throw refusal(tr`${displayAdminCommandAccessScope(readTargetScope(interaction))} nu este o comanda admin pe care o pot restrictiona, deci regula nu ar fi aplicata niciodata. Alege o comanda admin reala din autocomplete sau lasa \`command\` gol pentru regula globala.`);
    }
    const access = { mode, roleId: role.id, updatedBy: interaction.user?.id || "", updatedAt: dateNow() };
    const legacyKeys = scope === "global" ? [] : buildAdminCommandAccessScopeLookupKeys(scope).filter(key => key !== scope);
    await operationJournal.runJournaled(operationKey(interaction, ADMIN_ACCESS_SAVE_KIND, scope), ADMIN_ACCESS_SAVE_KIND, {
      guildId,
      scope,
      access,
      legacyKeys,
      audit: {
        userId: interaction.user?.id || "",
        action: "admin_access_set",
        details: `${displayAdminCommandAccessScope(scope)}: ${labelMode(mode)} <@&${role.id}>`
      }
    }, {
      schemaVersion: OPERATION_PAYLOAD_SCHEMA_VERSION,
      resourceKey: `admin-access:${guildId}:${scope}`,
      resourceVersion: journalResourceVersion(interaction.id)
    });
    return safeEdit(interaction, success(tr`${displayAdminCommandAccessScope(scope)} poate fi folosita de Administrator si de ${labelMode(mode)}: <@&${role.id}>.`));
  }

  async function handleList(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const scope = readTargetScope(interaction);
    const doc = await loadAdminAccessDoc(GuildModel, guildId);
    if (scope !== "global") {
      if (!parseAdminScopeId(scope) && !hasStoredRule(doc, scope)) {
        throw refusal(tr`${displayAdminCommandAccessScope(scope)} nu este o comanda admin, deci nu are reguli de acces. Alege o comanda din autocomplete.`);
      }
      return safeEdit(interaction, formatScopedAccess(doc, scope));
    }
    return sendPaginatedEditFlags(interaction, payload => safeEdit(interaction, payload), MessageFlags.Ephemeral, formatAccessList(doc).split("\n"));
  }

  async function handleDelete(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const scope = readTargetScope(interaction);
    if (!optionsOf(interaction, "delete admin-command-access").confirmed("confirm")) {
      return safeEdit(interaction, tr`Stergerea a fost anulata. Foloseste \`confirm:true\` numai daca vrei sa revii la accesul implicit.`);
    }
    const before = await loadAdminAccessDoc(GuildModel, guildId);
    const fallback = scope !== "global" && before?.adminCommandAccess
      ? tr`regula globala`
      : tr`accesul implicit: Administrator sau cod global de acces`;
    if (!hasStoredRule(before, scope)) {
      return safeEdit(interaction, notice(tr`nu exista o regula de rol pentru ${displayAdminCommandAccessScope(scope)}, deci nu am ce sterge. Se aplica ${fallback}.`));
    }
    await operationJournal.runJournaled(operationKey(interaction, ADMIN_ACCESS_DELETE_KIND, scope), ADMIN_ACCESS_DELETE_KIND, {
      guildId,
      scope,
      lookupKeys: buildAdminCommandAccessScopeLookupKeys(scope),
      audit: {
        userId: interaction.user?.id || "",
        action: "admin_access_delete",
        details: displayAdminCommandAccessScope(scope)
      }
    }, {
      schemaVersion: OPERATION_PAYLOAD_SCHEMA_VERSION,
      resourceKey: `admin-access:${guildId}:${scope}`,
      resourceVersion: journalResourceVersion(interaction.id)
    });
    return safeEdit(interaction, success(tr`regula de rol pentru ${displayAdminCommandAccessScope(scope)} a fost stearsa. Ramane ${fallback}.`));
  }

  async function handleAdminCommandAccess(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const authorizedInteraction = await authorizeOwner(interaction);
    if (!authorizedInteraction) return handledCommandError("owner-only-admin-command-access");
    await safeDefer(authorizedInteraction, true);
    if (isCommand(authorizedInteraction, "set admin-command-access")) return handleSet(authorizedInteraction, guildId);
    if (isCommand(authorizedInteraction, "delete admin-command-access")) return handleDelete(authorizedInteraction, guildId);
    if (isCommand(authorizedInteraction, "admin-command-access list")) return handleList(authorizedInteraction, guildId);
    throw refusal(tr`subcomanda de acces admin nu este recunoscuta.`);
  }

  return { handleAdminCommandAccess };
}

function isAdminCommandAccessCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "admin-command-access", "set admin-command-access", "delete admin-command-access");
}

function buildAdminCommandAccessCommandHandler(target: AdminCommandAccessContext) {
  const handlers = createAdminCommandAccessHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isAdminCommandAccessCommand(interaction),
    handle: async interaction => {
      return handlers.handleAdminCommandAccess(interaction);
    }
  };
  return { handlers, ...command };
}

export default {
  createAdminCommandAccessHandler,
  buildCommandHandler: buildAdminCommandAccessCommandHandler
};

export const ADMIN_ACCESS_HANDLER_KEYS = [
  "GuildAuditLogModel",
  "GuildModel",
  "MessageFlags",
  "OperationJournalModel",
  "accessCodeAttempts",
  "adminAlert",
  "env",
  "logger",
  "safeDefer",
  "safeEdit",
  "transactionRunner"
] as const;

export type AdminAccessKeysProof = Proven<ExactKeys<Parameters<typeof buildAdminCommandAccessCommandHandler>[0], typeof ADMIN_ACCESS_HANDLER_KEYS>>;
