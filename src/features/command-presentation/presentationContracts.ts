"use strict";

import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { ButtonBuilder, ButtonStyle } from "discord.js";
import type { InteractionMessage } from "./paginationTypes.js";

export type CommandLogEnd = (status?: string, endExtra?: Record<string, unknown>) => void;

interface EmbedFieldContent {
  name: string;
  value: string;
  inline?: boolean;
}

export interface ChainableEmbed {
  setColor: (value: number) => this;
  setTitle: (value: string) => this;
  setFooter: (value: { text: string; iconURL?: string }) => this;
  setURL: (value: string | null) => this;
  setDescription: (value: string | null) => this;
  setImage: (value: string | null) => this;
  setThumbnail: (value: string | null) => this;
  setTimestamp: (value?: Date | number | null) => this;
  setAuthor: (value: { name: string; iconURL?: string; url?: string }) => this;
  addFields: (...fields: EmbedFieldContent[]) => this;
}

export interface ButtonComponent {
  setCustomId: (value: string) => this;
  setLabel: (value: string) => this;
  setStyle: (value: ButtonStyle.Primary | ButtonStyle.Secondary) => this;
  setDisabled: (value: boolean) => this;
}

export interface ActionRowComponent<Button = ButtonBuilder> {
  addComponents: (...components: Button[]) => this;
}

export interface DeferEditInteraction {
  user?: { id?: unknown } | null;
  deferred?: boolean;
  replied?: boolean;
  deferReply?: (payload?: { flags?: number }) => Promise<unknown>;
  editReply?: (payload: DiscordReplyPayload) => Promise<InteractionMessage>;
  reply?: (payload: DiscordReplyPayload) => Promise<unknown>;
  followUp?: (payload: DiscordReplyPayload) => Promise<unknown>;
}

export type DeferredReplies = Pick<DeferEditInteraction, "deferReply" | "editReply">;

export interface LoggableInteraction {
  user?: { id?: unknown } | null;
  guild?: { id?: unknown } | null;
  channel?: { id?: unknown } | null;
}

export interface CommandReplies<Payload extends DiscordReplyPayload = DiscordReplyPayload, Edited = unknown> {
  safeDefer: (interaction: DeferEditInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DeferEditInteraction, payload: Payload) => Promise<Edited>;
}

export interface CommandCooldown {
  enforceCooldown: (interaction: DeferEditInteraction, command: string) => Promise<boolean>;
}

export interface CommandLog {
  startCommandLog: (interaction: LoggableInteraction, command: string, extra?: Record<string, unknown>) => CommandLogEnd;
}
