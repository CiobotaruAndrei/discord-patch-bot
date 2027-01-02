"use strict";

import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import type { APIModalInteractionResponseCallbackData, JSONEncodable } from "discord.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import type { AccessCodeAttempts } from "./accessCodeAttempts.js";
import type { GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import type { AdminCommandAccessByCommand, AdminCommandAccessConfig } from "../guild-config/adminAccessSettingsTypes.js";

import type { MaybePromise } from "../../shared/concurrentWork.js";
interface AdminGuardAnswers {
  followUp: (payload: AdminGuardPayload) => Promise<unknown>;
  deferReply: (payload?: { flags?: number }) => Promise<unknown>;
  editReply: (payload: DiscordReplyPayload) => Promise<unknown>;
}

type AdminGuardGameConfig = { key: string; name: string } & Record<string, unknown>;
export type AdminGuardPayload = { content: string; flags: number };

export type ModalSubmitLike = {
  user?: { id?: string } | null;
  customId?: string;
  deferred?: boolean;
  replied?: boolean;
  fields?: { getTextInputValue?: (customId: string) => string };
  reply?: (payload: AdminGuardPayload) => Promise<unknown>;
  followUp?: AdminGuardAnswers["followUp"] | undefined;
  deferReply?: AdminGuardAnswers["deferReply"] | undefined;
  editReply?: AdminGuardAnswers["editReply"] | undefined;
};

type GuildOwnerMember = {
  id?: string;
  user?: { id?: string } | null;
};

export type RoleLike = { id?: string; position?: number };
export type RoleCacheLike = {
  has: (roleId: string) => boolean;
  get?: (roleId: string) => RoleLike | undefined;
};
export type MemberRolesLike = RoleCacheLike | { cache?: RoleCacheLike | null; highest?: RoleLike | null } | readonly string[];

export type AdminGuardInteraction = {
  commandName?: string;
  guild?: {
    id?: string;
    ownerId?: string | null;
    fetchOwner?: () => Promise<GuildOwnerMember | null>;
    roles?: { cache?: RoleCacheLike | null } | null;
  } | null;
  member?: { roles?: MemberRolesLike | null } | null;
  memberPermissions?: { has: (permission: bigint) => boolean } | null;
  user?: { id?: string } | null;
  globalAccessCodeAuthorized?: boolean;
  isChatInputCommand?: () => boolean;
  deferred?: boolean;
  replied?: boolean;
  reply?: (payload: AdminGuardPayload) => Promise<unknown>;
  followUp?: AdminGuardAnswers["followUp"] | undefined;
  deferReply?: AdminGuardAnswers["deferReply"] | undefined;
  editReply?: AdminGuardAnswers["editReply"] | undefined;
  showModal?: (modal: JSONEncodable<APIModalInteractionResponseCallbackData>) => Promise<unknown>;
  awaitModalSubmit?: (options: { filter: (interaction: ModalSubmitLike) => boolean; time: number }) => Promise<ModalSubmitLike>;
  options?: {
    getSubcommand?: (required: false) => string | null;
    getSubcommandGroup?: (required?: boolean) => string | null;
  };
};

export type NextInteractionHandler<I extends AdminGuardInteraction = AdminGuardInteraction, G = AdminGuardGameConfig> = (interaction: I, games: readonly G[]) => MaybePromise<unknown>;
type RequireGuildAdmin = (interaction: AdminGuardInteraction) => Promise<boolean>;

export type GuildAdminAccessDoc = {
  adminCommandAccess?: AdminCommandAccessConfig | null;
  adminCommandAccessByCommand?: AdminCommandAccessByCommand | null;
};
export type GuildAdminAccessQuery = { lean: () => Promise<Record<string, unknown> | null> };
export type GuildAdminAccessModel = {
  findOne?: (filter: { _id: string }) => GuildAdminAccessQuery | Promise<Record<string, unknown> | null>;
  db?: { readyState?: number };
};
export type GuildModelLike = GuildAdminAccessModel;
export type AdminGuardAuditModel = GuildAuditLogModelLike & { db?: { readyState?: number } };

export type AdminCommandGuardDeps = {
  requireGuildAdmin: RequireGuildAdmin;
};

export type SecurityEnvSlice = {
  BOT_SENSITIVE_USER_IDS: readonly string[];
  BOT_GLOBAL_ACCESS_CODE?: string;
  BOT_GLOBAL_ACCESS_CODE_HASH?: string;
};

export type AdminCommandGuardContext = {
  GuildModel: GuildModelLike;
  GuildAuditLogModel: AdminGuardAuditModel;
  env: SecurityEnvSlice;
  adminAlert: (kind: AdminAlertKind, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string) => Promise<unknown>;
};

export type AccessCodeContext = AdminCommandGuardContext & { accessCodeAttempts: AccessCodeAttempts };

export type DefaultRequireGuildAdmin = RequireGuildAdmin & {
  isGuildAdmin: (interaction: AdminGuardInteraction) => boolean;
  hasConfiguredAdminRole: (interaction: AdminGuardInteraction, config: AdminCommandAccessConfig | null | undefined) => boolean;
  rejectNonAdmin: (interaction: AdminGuardInteraction) => Promise<void>;
};
