import type { DealInfo } from "../../sources/sourceTypes.js";
import type { PendingDiscount, PendingUpdate } from "../guild-config/notificationSettingsTypes.js";
import { dealPriceText } from "../../domain/deals/comparablePrice.js";
import { escapeInlineText } from "../../shared/discordText.js";
import { tr } from "../../shared/language/botLanguage.js";
import { numberFrom, textFrom } from "../../shared/plainValues.js";

const SECTION_MAX_CHARS = 2700;
const SECTION_MAX_LINES = 30;
const TITLE_MAX_CHARS = 90;
const MAX_LINK_CHARS = 300;
const UPDATES_COLOR = 0x5865f2;
const DEALS_COLOR = 0x2ecc71;

export interface DigestLine<Item> {
  item: Item;
  text: string;
}

export type DigestUpdate = { gameKey: string; update: PendingUpdate };

function linked(title: unknown, link: unknown): string {
  const text = escapeInlineText(textFrom(title).replaceAll("[", "(").replaceAll("]", ")"), TITLE_MAX_CHARS) || tr`fara titlu`;
  if (typeof link !== "string" || link.length > MAX_LINK_CHARS || !/^https?:\/\/\S+$/.test(link)) return text;
  return `[${text}](${link.replaceAll("(", "%28").replaceAll(")", "%29")})`;
}

export function updateLine({ gameKey, update }: DigestUpdate, gameName: string | undefined): DigestLine<DigestUpdate> {
  return { item: { gameKey, update }, text: `**${escapeInlineText(gameName ?? gameKey, 60)}** — ${linked(update.title, update.link ?? update.url)}` };
}

function savingsOf(deal: DealInfo): number {
  const savings = Math.round(numberFrom(deal.discountPercent ?? deal.savings));
  return Number.isFinite(savings) ? savings : 0;
}

export function dealLines(
  pending: readonly PendingDiscount[],
  currency: string,
  formatPrice: Parameters<typeof dealPriceText>[2]
): DigestLine<PendingDiscount>[] {
  return pending
    .flatMap(item => item.snapshot ? [{ item, deal: item.snapshot, savings: savingsOf(item.snapshot) }] : [])
    .sort((left, right) => right.savings - left.savings)
    .map(({ item, deal, savings }) => ({
      item,
      text: [
        linked(deal.title, deal.link ?? deal.url),
        `**${dealPriceText(deal, currency, formatPrice)}**${savings > 0 ? ` (-${savings}%)` : ""}`,
        ...(deal.store ? [escapeInlineText(deal.store, 40)] : [])
      ].join(" — ")
    }));
}

export function takeFitting<Item>(lines: readonly DigestLine<Item>[]): DigestLine<Item>[] {
  let used = 0;
  return lines.slice(0, SECTION_MAX_LINES).filter(line => {
    const cost = line.text.length + 3;
    if (used + cost > SECTION_MAX_CHARS) return false;
    used += cost;
    return true;
  });
}

function section(title: string, color: number, lines: readonly string[], left: number): Record<string, unknown> {
  return {
    title,
    color,
    description: lines.map(line => `• ${line}`).join("\n"),
    ...(left > 0 ? { footer: { text: tr`Inca ${left} raman pentru rezumatul de maine.` } } : {})
  };
}

interface DigestSections {
  updates: { lines: readonly string[]; left: number };
  deals: { lines: readonly string[]; left: number };
  roleIds: readonly (string | null | undefined)[];
  day: string;
}

export function buildDigestMessage({ updates, deals, roleIds, day }: DigestSections): Record<string, unknown> {
  const roles = [...new Set(roleIds.flatMap(id => id ? [id] : []))];
  return {
    content: [tr`**Rezumatul zilei ${day.split("-").reverse().join(".")}**`, ...roles.map(id => `<@&${id}>`)].join(" "),
    allowedMentions: { roles },
    embeds: [
      ...(updates.lines.length ? [section(tr`Update-uri (${updates.lines.length})`, UPDATES_COLOR, updates.lines, updates.left)] : []),
      ...(deals.lines.length ? [section(tr`Reduceri (${deals.lines.length})`, DEALS_COLOR, deals.lines, deals.left)] : [])
    ]
  };
}
