"use strict";

import { DISCORD_INVITE_PATTERN } from "../../../shared/discordInvites.js";
import { tr } from "../../../shared/language/botLanguage.js";

export const AD_REQUEST_STATUSES = ["pending", "approved", "rejected", "used", "expired", "cancelled"] as const;
export type AdRequestStatus = (typeof AD_REQUEST_STATUSES)[number];

export const AD_STRIKE_LIMIT = 3;

export interface AdRequestRecord {
  _id: string;
  guildId: string;
  requesterId: string;
  adText: string;
  fingerprint: string;
  link: string | null;
  invite: string | null;
  attachmentUrl: string | null;
  target: string | null;
  status: AdRequestStatus;
  ownerId: string | null;
  requestedAt: Date;
  respondedAt: Date | null;
  usedAt: Date | null;
  expiresAt: Date | null;
}

export interface AdAttemptRecord {
  _id: string;
  guildId: string;
  userId: string;
  strikes: number;
  totalDeleted: number;
  totalDetected?: number;
  totalWarns: number;
  lastAttemptAt: Date | null;
  lastChannelId: string | null;
  history: Array<{ at: Date; channelId: string | null; summary: string; warned: boolean; deleted?: boolean }>;
}

const NEWLINE = String.fromCharCode(10);

const LINK_PATTERN = /https?:\/\/[^\s]+|\bwww\.[^\s]+/i;
const DESTINATION_PATTERN = new RegExp(`${LINK_PATTERN.source}|${DISCORD_INVITE_PATTERN.source}`, "gi");

const PROMO_PHRASES = [
  "intra pe serverul", "intrati pe serverul", "vino pe serverul", "veniti pe server", "veniti pe serverul",
  "aboneaza-te", "abonati-va", "urmariti-ma", "urmareste-ma", "follow me",
  "join my", "join our", "check out my", "check my channel",
  "vand", "cumpara de la", "reducere la magazinul", "cont de vanzare",
  "boost ieftin", "nitro gratis", "free nitro"
];

const CONTEXT_PHRASES = [
  "server nou", "serverul meu", "comunitatea mea", "canalul meu", "pagina mea", "subscribe",
  "promovez", "promovare", "promovarea", "vinde", "vandut", "giveaway pe serverul"
];

function phraseMatchers(phrases: readonly string[]): Array<{ phrase: string; pattern: RegExp }> {
  return phrases.map(phrase => ({
    phrase,
    pattern: new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, "u")
  }));
}

const PROMO_MATCHERS = phraseMatchers(PROMO_PHRASES);
const CONTEXT_MATCHERS = phraseMatchers(CONTEXT_PHRASES);

export function quoteUntrusted(text: string): string {
  return text
    .replace(/```/g, "` ``")
    .split(NEWLINE)
    .map(line => `> ${line}`)
    .join(NEWLINE);
}

export function normalizeAdText(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s:/.@-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface AdAttachmentIdentity {
  name?: string | null;
  size?: number | null;
  hash?: string | null;
}

const UNHASHED_ATTACHMENT = "atasament-neverificat";

function attachmentIdentity(attachment: AdAttachmentIdentity | null): string {
  if (!attachment) return "";
  const hash = typeof attachment.hash === "string" && attachment.hash ? attachment.hash : null;
  return hash ? `sha256:${hash}` : UNHASHED_ATTACHMENT;
}

function attachmentUnverified(fingerprint: string): boolean {
  return fingerprint.endsWith(`::${UNHASHED_ATTACHMENT}`);
}

function exactDestinations(text: string): string {
  return Array.from(text.matchAll(DESTINATION_PATTERN), match => trimSentencePunctuation(match[0])).join(" ");
}

function fingerprintText(text: string): string {
  const normalized = normalizeAdText(text).replace(/\s+/g, "");
  const destinations = exactDestinations(text);
  return destinations ? `${normalized}|${destinations}` : normalized;
}

export function adFingerprint(text: string, attachment: AdAttachmentIdentity | null): string {
  return `${fingerprintText(text)}::${attachmentIdentity(attachment)}`;
}

function currentFingerprint(record: AdRequestRecord): string {
  const separator = record.fingerprint.lastIndexOf("::");
  return separator >= 0 && record.adText
    ? `${fingerprintText(record.adText)}${record.fingerprint.slice(separator)}`
    : record.fingerprint;
}

export function extractInvite(text: string): string | null {
  return DISCORD_INVITE_PATTERN.exec(text)?.[0] ?? null;
}

export function extractLink(text: string): string | null {
  return LINK_PATTERN.exec(text)?.[0] ?? null;
}

const HANDLE_PATTERN = /(?:^|\s)@([A-Za-z0-9_.]{3,32})\b/;

export function extractPromotedTarget(text: string, attachmentUrl?: string | null): string | null {
  const invite = extractInvite(text);
  if (invite) {
    const code = invite.split("/").filter(part => part.length > 0).pop();
    return code ? `invitatie:${code}` : null;
  }

  const link = extractLink(text);
  if (link) {
    const trimmed = trimSentencePunctuation(link);
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = safeUrl(normalized);
    if (parsed) {
      const path = parsed.pathname.replace(/\/+$/, "");
      return `link:${parsed.host}${path.length > 1 ? path : ""}`;
    }
    return `link:${trimmed}`;
  }

  const handle = HANDLE_PATTERN.exec(text)?.[1];
  if (handle) return `cont:@${handle}`;

  if (attachmentUrl) return "atasament";
  return null;
}

const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

function trimSentencePunctuation(value: string): string {
  let trimmed = value.replace(TRAILING_PUNCTUATION, "");
  while (trimmed.endsWith(")") && countOf(trimmed, ")") > countOf(trimmed, "(")) {
    trimmed = trimmed.slice(0, -1).replace(TRAILING_PUNCTUATION, "");
  }
  while (trimmed.endsWith("]") && countOf(trimmed, "]") > countOf(trimmed, "[")) {
    trimmed = trimmed.slice(0, -1).replace(TRAILING_PUNCTUATION, "");
  }
  return trimmed;
}

function countOf(value: string, character: string): number {
  let total = 0;
  for (const entry of value) if (entry === character) total += 1;
  return total;
}

function safeUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export interface AdDetection {
  isAd: boolean;
  reasons: string[];
  invite: string | null;
  link: string | null;
}

function contextPhrase(normalized: string, hasDestination: boolean): string | undefined {
  const matched = CONTEXT_MATCHERS.filter(candidate => candidate.pattern.test(normalized));
  return hasDestination || matched.length > 1 ? matched[0]?.phrase : undefined;
}

export function detectAd(text: string, attachmentCount: number): AdDetection {
  const normalized = normalizeAdText(text);
  const invite = extractInvite(text);
  const link = extractLink(text);
  const reasons: string[] = [];

  if (invite) reasons.push(tr`invitatie catre alt server`);
  const phrase = PROMO_MATCHERS.find(candidate => candidate.pattern.test(normalized))?.phrase
    ?? contextPhrase(normalized, Boolean(invite || link || HANDLE_PATTERN.test(text) || attachmentCount > 0));
  if (phrase) reasons.push(tr`formulare de promovare: „${phrase}"`);
  if (link && phrase) reasons.push(tr`link insotit de text de promovare`);
  if (!invite && !phrase && link && attachmentCount > 0) reasons.push(tr`link plus atasament promotional`);

  return { isAd: reasons.length > 0, reasons, invite, link };
}

export function scopeMatchesAdApproval(record: AdRequestRecord, fingerprint: string, requesterId: string): boolean {
  if (attachmentUnverified(fingerprint) || attachmentUnverified(record.fingerprint)) return false;
  return record.requesterId === requesterId
    && (record.fingerprint === fingerprint || currentFingerprint(record) === fingerprint);
}

export type StrikeOutcome =
  | { kind: "first"; strikes: number }
  | { kind: "warning"; strikes: number }
  | { kind: "warn-issued"; strikes: number };

export function strikeOutcome(strikesAfter: number): StrikeOutcome {
  if (strikesAfter >= AD_STRIKE_LIMIT) return { kind: "warn-issued", strikes: AD_STRIKE_LIMIT };
  if (strikesAfter === AD_STRIKE_LIMIT - 1) return { kind: "warning", strikes: strikesAfter };
  return { kind: "first", strikes: strikesAfter };
}

export function describeStrike(outcome: StrikeOutcome, deleted = true, warned = true): string {
  const head = deleted
    ? tr`Reclama a fost stearsa.`
    : tr`Reclama a fost detectata, dar NU a putut fi stearsa si este in continuare vizibila.`;
  if (outcome.kind === "warn-issued") {
    const warnText = warned ? tr`a fost adaugat automat un warn` : tr`trebuia adaugat automat un warn`;
    return tr`${head} Tentativa ${AD_STRIKE_LIMIT}/${AD_STRIKE_LIMIT}: ${warnText}. Contorul revine la 0/${AD_STRIKE_LIMIT}, iar istoricul ramane salvat.`;
  }
  if (outcome.kind === "warning") {
    return tr`${head} Tentativa ${outcome.strikes}/${AD_STRIKE_LIMIT}. Urmatoarea tentativa produce un warn automat.`;
  }
  return tr`${head} Tentativa ${outcome.strikes}/${AD_STRIKE_LIMIT}.`;
}
