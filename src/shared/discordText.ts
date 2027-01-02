"use strict";

import { tr } from "./language/botLanguage.js";
import { textFrom } from "./plainValues.js";

const MARKDOWN_AND_MENTION = /[\\`*_~|>@<:#]/g;

function singleLine(value: unknown): string {
  return textFrom(value).replace(/[\r\n\t]+/g, " ").trim();
}

export function escapeInlineText(value: unknown, maxLength = 300): string {
  let escaped = "";
  for (const char of singleLine(value)) {
    const next = char.replace(MARKDOWN_AND_MENTION, found => `\\${found}`);
    if (escaped.length + next.length > maxLength) break;
    escaped += next;
  }
  return escaped;
}

export function inlineCode(value: unknown, maxLength = 300): string {
  return `\`${singleLine(value).replaceAll("`", "'").slice(0, maxLength)}\``;
}

export function formatUserReference(userId: string | null | undefined): string {
  return userId ? `<@${userId}>` : tr`user necunoscut`;
}

export const NO_MENTIONS = { parse: [] as string[] };

export function quoteUntrusted(text: string): string {
  return text
    .replace(/```/g, "` ``")
    .split("\n")
    .map(line => `> ${line}`)
    .join("\n");
}
