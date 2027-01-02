"use strict";

import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { Interaction } from "discord.js";
import type { IncomingMessage } from "../../shared/incomingMessage.js";

export interface LifecycleState {
  isShuttingDown: boolean;
}

export type LifecycleDiscordInteraction = Interaction;

export interface LifecycleDiscordChannel {
  id?: string;
  send?: (payload: DiscordReplyPayload) => Promise<unknown>;
  isTextBased?: () => boolean;
  permissionsFor?: (memberId: string) => unknown;
}

export interface LifecycleDiscordGuild {
  id?: string;
  name?: string;
  systemChannel?: LifecycleDiscordChannel | null;
  channels?: { cache?: { find: (predicate: (channel: LifecycleDiscordChannel) => boolean) => LifecycleDiscordChannel | undefined } };
  client?: { user?: { id?: string } | null };
}

export interface LifecycleDiscordGuildMember {
  id?: string;
  guild?: { id?: string } | null;
  joinedTimestamp?: number;
  user?: { id?: string; tag?: string; bot?: boolean; createdTimestamp?: number } | null;
}

export interface LifecycleDiscordServerMember extends LifecycleDiscordGuildMember {
  id: string;
  guild: { id: string };
}

export interface LifecycleDiscordRole {
  id: string;
  guild: { id: string };
  permissions: { has: (flag: bigint) => boolean; bitfield?: bigint };
}

export interface LifecycleDiscordDeletedChannel {
  id: string;
  guild?: { id: string } | null;
}

export interface LifecycleDiscordMessage {
  partial?: boolean;
  editedTimestamp?: number | null;
  guild?: { id?: string } | null;
  author?: { id?: string; tag?: string; bot?: boolean } | null;
  channel?: { id?: string } | null;
  content?: string | null;
  mentions?: {
    users?: { size?: number };
    roles?: { size?: number };
    everyone?: boolean;
  } | null;
}

export interface LifecycleEventClient {
  user?: { id?: string; tag?: string } | null;
  once: (event: "clientReady", listener: () => void) => void;
  on: {
    (event: "interactionCreate", listener: (interaction: LifecycleDiscordInteraction) => void): void;
    (event: "guildCreate", listener: (guild: LifecycleDiscordGuild) => void): void;
    (event: "guildMemberAdd", listener: (member: LifecycleDiscordGuildMember) => void): void;
    (event: "messageCreate", listener: (message: LifecycleDiscordMessage) => void): void;
    (event: "messageUpdate", listener: (previous: LifecycleDiscordMessage, next?: LifecycleDiscordMessage) => void): void;
    (event: "roleUpdate", listener: (previous: LifecycleDiscordRole, next?: LifecycleDiscordRole) => void): void;
    (event: "roleCreate", listener: (role: LifecycleDiscordRole) => void): void;
    (event: "roleDelete", listener: (role: LifecycleDiscordRole) => void): void;
    (event: "guildMemberUpdate", listener: (previous: LifecycleDiscordServerMember, next?: LifecycleDiscordServerMember) => void): void;
    (event: "guildMemberAvailable", listener: (member: LifecycleDiscordServerMember) => void): void;
    (event: "guildMemberRemove", listener: (member: LifecycleDiscordGuildMember) => void): void;
    (event: "guildBanAdd", listener: (ban: LifecycleDiscordGuildMember) => void): void;
    (event: "guildBanRemove", listener: (ban: LifecycleDiscordGuildMember) => void): void;
    (event: "channelCreate", listener: (channel: LifecycleDiscordDeletedChannel) => void): void;
    (event: "channelDelete", listener: (channel: LifecycleDiscordDeletedChannel) => void): void;
    (event: "channelUpdate", listener: (previous: LifecycleDiscordDeletedChannel, next?: LifecycleDiscordDeletedChannel) => void): void;
    (event: "webhooksUpdate", listener: (channel: LifecycleDiscordDeletedChannel) => void): void;
    (event: "guildAuditLogEntryCreate", listener: (entry: unknown, guild: unknown) => void): void;
    (event: "error" | "shardError", listener: (err: unknown) => void): void;
    (event: "warn", listener: (message: string) => void): void;
  };
}

export interface SecurityGatewayRuntime {
  handleGuildMemberAdd: (member: LifecycleDiscordGuildMember) => Promise<void>;
  handleMessage: (message: IncomingMessage) => Promise<void>;
  handleChannelDelete: (channel: LifecycleDiscordDeletedChannel) => Promise<void>;
}

export interface PermissionDelegationGatewayRuntime {
  handleRoleUpdate: (previous: LifecycleDiscordRole, next: LifecycleDiscordRole) => Promise<void>;
  handleGuildMemberUpdate: (previous: LifecycleDiscordServerMember, next: LifecycleDiscordServerMember) => Promise<void>;
  handleGuildMemberAvailable: (member: LifecycleDiscordServerMember) => Promise<void>;
  handleRoleCreate: (role: LifecycleDiscordRole) => Promise<void>;
  handleChannelUpdate: (previous: LifecycleDiscordDeletedChannel, next: LifecycleDiscordDeletedChannel) => Promise<void>;
  handleWebhookUpdate: (channel: LifecycleDiscordDeletedChannel) => Promise<void>;
}

export interface ModerationLifecycleGatewayRuntime {
  cleanupExpired: () => Promise<void>;
}

export interface ServerEventLogGatewayRuntime {
  handleGuildMemberAdd: (member: LifecycleDiscordGuildMember) => Promise<void>;
  handleChannelCreate: (channel: LifecycleDiscordDeletedChannel) => Promise<void>;
  handleChannelDelete: (channel: LifecycleDiscordDeletedChannel) => Promise<void>;
  handleRoleCreate: (role: LifecycleDiscordRole) => Promise<void>;
  handleRoleDelete: (role: LifecycleDiscordRole) => Promise<void>;
  handleGuildBanAdd: (ban: LifecycleDiscordGuildMember) => Promise<void>;
  handleGuildBanRemove: (ban: LifecycleDiscordGuildMember) => Promise<void>;
  handleGuildMemberRemove: (member: LifecycleDiscordGuildMember) => Promise<void>;
  handleGuildMemberTimeout: (previous: LifecycleDiscordGuildMember, next: LifecycleDiscordGuildMember) => Promise<void>;
}
