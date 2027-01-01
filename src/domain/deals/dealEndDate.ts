"use strict";

import { discordTime } from "../../shared/discordMoment.js";
import { numberFrom } from "../../shared/plainValues.js";

export const UNKNOWN_DEAL_END = "Nespecificat";

const DAY_MS = 86_400_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const YEAR_ROLLOVER_MS = 183 * DAY_MS;

export interface DealEnd {
  atMs: number;
  dayOnly: boolean;
}

function endOfDay(year: number, month: number, day: number): DealEnd | null {
  const start = Date.UTC(year, month, day);
  const date = new Date(start);
  return date.getUTCMonth() === month && date.getUTCDate() === day ? { atMs: start + DAY_MS - 1, dayOnly: true } : null;
}

function namedMonthEnd(raw: string, now: number): DealEnd | null {
  const dayFirst = /^(\d{1,2})\s+([a-z]{3,9})\.?(?:,?\s+(\d{4}))?(?:\s*@.*)?$/i.exec(raw);
  const monthFirst = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?(?:\s*@.*)?$/i.exec(raw);
  const day = numberFrom(dayFirst?.[1] ?? monthFirst?.[2]);
  const monthName = (dayFirst?.[2] ?? monthFirst?.[1] ?? "").slice(0, 3).toLowerCase();
  const year = dayFirst?.[3] ?? monthFirst?.[3];
  const month = MONTHS.indexOf(monthName);
  if (month < 0) return null;
  if (year) return endOfDay(Number(year), month, day);
  const currentYear = new Date(now).getUTCFullYear();
  const candidate = endOfDay(currentYear, month, day);
  return candidate && now - candidate.atMs > YEAR_ROLLOVER_MS ? endOfDay(currentYear + 1, month, day) : candidate;
}

export function parseDealEnd(text: string, now: number): DealEnd | null {
  const raw = text.trim();
  const numeric = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(raw);
  if (numeric) return endOfDay(numberFrom(numeric[3]), numberFrom(numeric[2]) - 1, numberFrom(numeric[1]));
  const named = namedMonthEnd(raw, now);
  if (named) return named;
  if (!/\b\d{4}\b/.test(raw)) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? { atMs: parsed, dayOnly: false } : null;
}

interface DealEndSource {
  endsAt?: string | Date | null | undefined;
  endDateStr?: string | null | undefined;
}

export function dealEndOf({ endsAt, endDateStr }: DealEndSource, now: number): DealEnd | null {
  const exact = endsAt ? new Date(endsAt).getTime() : NaN;
  if (Number.isFinite(exact)) return { atMs: exact, dayOnly: false };
  return endDateStr ? parseDealEnd(endDateStr, now) : null;
}

export function dealEndLabel(deal: DealEndSource, now: number): string | null {
  const end = dealEndOf(deal, now);
  if (end) return `${discordTime(end.atMs, end.dayOnly ? "D" : "f")} (${discordTime(end.atMs, "R")})`;
  const text = deal.endDateStr?.trim() ?? "";
  return text && text !== UNKNOWN_DEAL_END ? text : null;
}
