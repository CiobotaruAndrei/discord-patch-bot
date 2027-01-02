"use strict";

function segmentOversizedLine(line: string, maxLength: number): string[] {
  if (line.length <= maxLength) return [line];
  const segments: string[] = [];
  for (let offset = 0; offset < line.length; offset += maxLength) {
    segments.push(line.slice(offset, offset + maxLength));
  }
  return segments;
}

import { MessageFlags } from "discord.js";
import type { DiscordReplyPayload } from "./discordReplyPayload.js";
import { isRecord, recordOf } from "./unknownValues.js";
import { tr } from "./language/botLanguage.js";

const MESSAGE_MAX_LENGTH = 2000;

export function paginateTextLines(lines: readonly string[], maxLength = 1900): string[] {
  const pages: string[] = [];
  let current = "";
  for (const rawLine of lines) {
    for (const line of segmentOversizedLine(rawLine, maxLength)) {
      const candidate = current ? `${current}\n${line}` : line;
      if (candidate.length <= maxLength) {
        current = candidate;
        continue;
      }
      if (current) pages.push(current);
      current = line;
    }
  }
  if (current) pages.push(current);
  return pages;
}

export async function sendInPages(send: (payload: DiscordReplyPayload) => Promise<unknown>, payload: DiscordReplyPayload): Promise<unknown> {
  const content = isRecord(payload) ? payload.content : undefined;
  if (typeof content !== "string" || content.length <= MESSAGE_MAX_LENGTH) return send(payload);
  const [firstPage, ...rest] = paginateTextLines(content.split("\n"));
  const first = await send({ ...recordOf(payload), content: firstPage });
  for (const page of rest) await send({ content: page, allowedMentions: { parse: [] } });
  return first;
}

export async function sendTextPages(
  interaction: {
    reply: (payload: DiscordReplyPayload) => Promise<unknown>;
    followUp?: (payload: DiscordReplyPayload) => Promise<unknown>;
  },
  lines: readonly string[],
  emptyMessage: string,
  ephemeral = true
): Promise<unknown> {
  const flags = ephemeral ? MessageFlags.Ephemeral : undefined;
  const pages = paginateTextLines(lines.length ? lines : [emptyMessage]);
  const first = await interaction.reply({ content: pages[0], flags });
  for (const page of pages.slice(1)) {
    if (interaction.followUp) await interaction.followUp({ content: page, flags });
  }
  return first;
}

export async function sendPaginatedEdit(
  interaction: { followUp?: (payload: DiscordReplyPayload) => Promise<unknown> },
  safeEdit: (payload: { content: string; allowedMentions?: unknown }) => Promise<unknown>,
  lines: readonly string[],
  options: { ephemeral?: boolean; emptyMessage?: string; allowedMentions?: unknown } = {}
): Promise<unknown> {
  const flags = options.ephemeral ?? true ? MessageFlags.Ephemeral : undefined;
  const mentions = options.allowedMentions;
  const [firstPage = "", ...rest] = paginateTextLines(lines.length ? lines : [options.emptyMessage ?? tr`Lista este goala.`]);
  const first = await safeEdit(mentions !== undefined ? { content: firstPage, allowedMentions: mentions } : { content: firstPage });
  for (const page of rest) {
    if (interaction.followUp) {
      await interaction.followUp(mentions !== undefined ? { content: page, flags, allowedMentions: mentions } : { content: page, flags });
    }
  }
  return first;
}

export async function sendPaginatedEditFlags(
  interaction: { followUp?: (payload: { content: string; flags?: number }) => Promise<unknown> },
  safeEdit: (payload: { content: string }) => Promise<unknown>,
  ephemeralFlag: number,
  lines: readonly string[],
  emptyMessage = tr`Lista este goala.`
): Promise<unknown> {
  const [firstPage = "", ...rest] = paginateTextLines(lines.length ? lines : [emptyMessage]);
  const first = await safeEdit({ content: firstPage });
  for (const page of rest) {
    if (interaction.followUp) await interaction.followUp({ content: page, flags: ephemeralFlag });
  }
  return first;
}
