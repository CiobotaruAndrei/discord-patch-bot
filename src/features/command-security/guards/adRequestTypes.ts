"use strict";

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

const INVITE_PATTERN = /(?:discord(?:app)?\.com\/invite|discord\.gg|discord\.me|dsc\.gg|invite\.gg)\/[\w-]+/i;
const LINK_PATTERN = /https?:\/\/[^\s]+|\bwww\.[^\s]+/i;
const DESTINATION_PATTERN = new RegExp(`${LINK_PATTERN.source}|${INVITE_PATTERN.source}`, "gi");

const PROMO_PHRASES = [
  "intra pe serverul", "intrati pe serverul", "vino pe serverul", "veniti pe server", "veniti pe serverul",
  "server nou", "serverul meu", "comunitatea mea", "canalul meu", "pagina mea",
  "aboneaza-te", "abonati-va", "urmariti-ma", "urmareste-ma", "follow me", "subscribe",
  "join my", "join our", "check out my", "check my channel", "promovez", "promovare", "promovarea",
  "vand", "vinde", "vandut", "cumpara de la", "reducere la magazinul", "cont de vanzare",
  "boost ieftin", "nitro gratis", "free nitro", "giveaway pe serverul"
];

const PROMO_MATCHERS = PROMO_PHRASES.map(phrase => ({
  phrase,
  pattern: new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, "u")
}));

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

export interface AdAttachmentIdentity {
  name?: string | null;
  size?: number | null;
  hash?: string | null;
}

export const UNHASHED_ATTACHMENT = "atasament-neverificat";

export function attachmentIdentity(attachment: AdAttachmentIdentity | null): string {
  if (!attachment) return "";
  const hash = typeof attachment.hash === "string" && attachment.hash ? attachment.hash : null;
  return hash ? `sha256:${hash}` : UNHASHED_ATTACHMENT;
}

export function attachmentUnverified(fingerprint: string): boolean {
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
  return INVITE_PATTERN.exec(text)?.[0] ?? null;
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

export function detectAd(text: string, attachmentCount: number): AdDetection {
  const normalized = normalizeAdText(text);
  const invite = extractInvite(text);
  const link = extractLink(text);
  const reasons: string[] = [];

  if (invite) reasons.push("invitatie catre alt server");
  const phrase = PROMO_MATCHERS.find(candidate => candidate.pattern.test(normalized))?.phrase;
  if (phrase) reasons.push(`formulare de promovare: „${phrase}"`);
  if (link && phrase) reasons.push("link insotit de text de promovare");
  if (!invite && !phrase && link && attachmentCount > 0) reasons.push("link plus atasament promotional");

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
    ? "Reclama a fost stearsa."
    : "Reclama a fost detectata, dar NU a putut fi stearsa si este in continuare vizibila.";
  if (outcome.kind === "warn-issued") {
    const warnText = warned ? "a fost adaugat automat un warn" : "trebuia adaugat automat un warn";
    return `${head} Tentativa ${AD_STRIKE_LIMIT}/${AD_STRIKE_LIMIT}: ${warnText}. Contorul revine la 0/${AD_STRIKE_LIMIT}, iar istoricul ramane salvat.`;
  }
  if (outcome.kind === "warning") {
    return `${head} Tentativa ${outcome.strikes}/${AD_STRIKE_LIMIT}. Urmatoarea tentativa produce un warn automat.`;
  }
  return `${head} Tentativa ${outcome.strikes}/${AD_STRIKE_LIMIT}.`;
}
