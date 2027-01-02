"use strict";

import { MessageFlags } from "discord.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";

interface DeferrableInteraction {
  reply: (payload: DiscordReplyPayload) => Promise<unknown>;
  deferReply?: (options: { flags: number }) => Promise<unknown>;
  editReply?: (payload: DiscordReplyPayload) => Promise<unknown>;
  followUp?: (payload: DiscordReplyPayload) => Promise<unknown>;
}

export interface EphemeralResponder {
  reply: (payload: DiscordReplyPayload) => Promise<unknown>;
  followUp: (payload: DiscordReplyPayload) => Promise<unknown>;
}

function contentOnly(payload: DiscordReplyPayload): DiscordReplyPayload {
  return typeof payload === "object" && payload !== null && "content" in payload && typeof payload.content === "string"
    ? { content: payload.content }
    : payload;
}

export async function deferEphemeralResponder(interaction: DeferrableInteraction): Promise<EphemeralResponder> {
  const followUp = async (payload: DiscordReplyPayload): Promise<unknown> => interaction.followUp?.(payload);
  if (!interaction.deferReply || !interaction.editReply) {
    return { reply: payload => interaction.reply(payload), followUp };
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  return { reply: async payload => interaction.editReply?.(contentOnly(payload)), followUp };
}
