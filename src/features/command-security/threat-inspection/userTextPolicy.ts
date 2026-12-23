"use strict";

export type UserTextPolicy = "text-no-links" | "identifier" | "explicit-url" | "attachment";

export const USER_TEXT_FIELD_POLICIES = Object.freeze({
  "moderation.reason": "text-no-links",
  "report.bug.description": "text-no-links",
  "report.complaint.reason": "text-no-links",
  "suggest-command.name": "identifier",
  "suggest-command.description": "text-no-links",
  "game-alias.alias": "identifier",
  "template.text": "text-no-links",
  "youtube.message-template": "text-no-links",
  "youtube.channel-reference": "explicit-url",
  "moderation.attachment": "attachment"
} satisfies Record<string, UserTextPolicy>);

export type UserTextField = keyof typeof USER_TEXT_FIELD_POLICIES;

const LINK_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/|\bwww\./i;
const IP_ADDRESS_WITH_PATH = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\//;
const DOTTED_WORDS = /[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?/gi;
const TOP_LEVEL_DOMAIN = /^[a-z][a-z0-9-]*[a-z0-9]$/i;
const FILE_EXTENSIONS = new Set([
  "exe", "dll", "sys", "bat", "msi", "txt", "log", "ini", "cfg", "json", "xml", "csv", "pdf", "doc", "docx",
  "png", "jpg", "jpeg", "gif", "webp", "mp3", "mp4", "wav", "rar", "sav", "bak", "dmp", "jar", "apk", "iso"
]);

function looksLikeDomain(candidate: string): boolean {
  const hasPath = candidate.endsWith("/");
  const lastLabel = candidate.replace(/\/$/, "").split(".").at(-1) ?? "";
  if (!TOP_LEVEL_DOMAIN.test(lastLabel)) return false;
  return hasPath || !FILE_EXTENSIONS.has(lastLabel.toLowerCase());
}

export function containsExternalLink(value: string): boolean {
  if (LINK_PATTERN.test(value) || IP_ADDRESS_WITH_PATH.test(value)) return true;
  return (value.match(DOTTED_WORDS) ?? []).some(looksLikeDomain);
}

export function validateUserText(field: UserTextField, value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  const policy = USER_TEXT_FIELD_POLICIES[field];
  if (!normalized) return "";
  if ((policy === "text-no-links" || policy === "identifier") && containsExternalLink(normalized)) {
    throw new Error("Campul nu poate contine linkuri. Incarca dovezile ca atasament direct cand comanda permite acest lucru.");
  }
  return normalized;
}

export default { USER_TEXT_FIELD_POLICIES, containsExternalLink, validateUserText };
