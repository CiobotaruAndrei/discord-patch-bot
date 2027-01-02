"use strict";

import type { CommandReplies, DeferredReplies } from "../command-presentation/presentationContracts.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import type { DirectAttachment } from "../moderation/moderationInputPolicy.js";
import type { NewAccountAlertClaim, NewAccountAlertDeliveryModelLike } from "../account-security/newAccountAlertDedup.js";
import type { PermissionRequestModelLike } from "../moderation-guard/permissionRequestRepository.js";
import type { RaidIncidentModelLike } from "../anti-raid/antiRaidIncidentRepository.js";
import type { AdRequestModelLike, AdAttemptModelLike } from "../ad-protection/adProtectionRepository.js";
import type { ChannelLockRecoveryModelLike } from "../channel-lock/channelLockRecoveryRepository.js";
import type { OperationJournalModelLike } from "../../shared/operationJournalContracts.js";
import type { GuildSettingsLike } from "./securitySettingsContracts.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";

export type AccountAlertClaimFn = (guildId: string, userId: string) => Promise<NewAccountAlertClaim | null>;

export type SecurityOptions = {
  getSubcommand: () => string;
  getInteger: (name: string, required?: boolean) => number | null;
  getString: (name: string, required?: boolean) => string | null;
  getChannel: (name: string, required?: boolean) => SecurityChannel | null;
  getBoolean?: (name: string, required?: boolean) => boolean | null;
  getAttachment?: (name: string, required?: boolean) => DirectAttachment | null;
};

export type SecurityChannel = {
  id?: string;
  send?: (payload: DiscordReplyPayload) => Promise<unknown>;
  permissionOverwrites?: {
    cache?: { get: (targetId: string) => { allow?: { has: (permission: "SendMessages") => boolean }; deny?: { has: (permission: "SendMessages") => boolean } } | undefined };
    edit: (roleId: string, permissions: { SendMessages: boolean | null }) => Promise<unknown>;
  };
  permissionsFor?: (memberId: string) => { has: (flag: bigint) => boolean } | null | undefined;
  bulkDelete?: (amount: number, filterOld?: boolean) => Promise<unknown>;
};

export type SecurityMember = {
  user?: { id?: string; tag?: string; bot?: boolean; createdTimestamp?: number } | null;
  joinedTimestamp?: number | null;
};
export type SecurityMemberCollection = { values: () => IterableIterator<SecurityMember> };
export type BotGuildMember = {
  id: string;
  permissions?: { has: (flag: bigint) => boolean } | null;
  roles?: { highest?: { position?: number } | null } | null;
};
export type SecurityInteraction = DeferredReplies & {
  commandName?: string;
  guild?: {
    id?: string;
    ownerId?: string;
    roles?: { everyone?: { id: string } };
    members?: { me?: BotGuildMember | null; fetch: () => Promise<SecurityMemberCollection> };
    channels?: {
      cache?: { get: (channelId: string) => SecurityChannel | undefined };
      fetch: (channelId: string) => Promise<SecurityChannel | null>;
    };
  } | null;
  channel?: SecurityChannel | null;
  options: SecurityOptions;
  user?: { id?: string } | null;
  isChatInputCommand?: () => boolean;
  globalAccessCodeAuthorized?: boolean;
  deferred?: boolean;
  replied?: boolean;
  reply?: (payload: DiscordReplyPayload) => Promise<unknown>;
  followUp?: (payload: DiscordReplyPayload) => Promise<unknown>;
};

export type SecurityDeps = CommandReplies<DiscordReplyPayload> & {
  GuildModel: GuildWriteModel;
  getGuildSettings: (guildId: string) => Promise<GuildSettingsLike>;
  checkChannelPermissions: (interaction: SecurityInteraction, channelId: string) => Promise<{
    viewChannel: boolean;
    sendMessages: boolean;
    embedLinks: boolean;
  } | null>;
  logger: LoggerFunction;
  NewAccountAlertDeliveryModel: NewAccountAlertDeliveryModelLike;
  ChannelLockRecoveryModel: Pick<ChannelLockRecoveryModelLike, "updateOne" | "find" | "deleteOne">;
  OperationJournalModel: OperationJournalModelLike;
  PermissionRequestModel: PermissionRequestModelLike;
  RaidIncidentModel: RaidIncidentModelLike;
  AdRequestModel: AdRequestModelLike;
  AdAttemptModel: AdAttemptModelLike;
  captureRaidBaseline: (guildId: string) => Promise<boolean>;
  captureWebhookBaseline: (guildId: string) => Promise<boolean>;
};

export type OverwriteEditor = (roleId: string, permissions: { SendMessages: boolean | null }) => Promise<unknown>;
export type SecurityLogger = NonNullable<SecurityDeps["logger"]>;
