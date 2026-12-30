"use strict";

import { dateNow } from "../../shared/clock.js";
import { tr } from "../../shared/language/botLanguage.js";
import { discordTime } from "../../shared/discordMoment.js";

const RECENT_ACCOUNT_MONTHS = 3;

export function recentAccountCutoff(now: Date): Date {
  const cutoff = new Date(now);
  const day = cutoff.getUTCDate();
  cutoff.setUTCDate(1);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RECENT_ACCOUNT_MONTHS);
  const lastDay = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate();
  cutoff.setUTCDate(Math.min(day, lastDay));
  return cutoff;
}

export function isRecentAccount(createdTimestamp: number | undefined, now = dateNow()): boolean {
  if (typeof createdTimestamp !== "number" || !Number.isFinite(createdTimestamp)) return true;
  return createdTimestamp >= recentAccountCutoff(now).getTime();
}

export function accountAgeLabel(createdTimestamp: number | undefined): string {
  if (typeof createdTimestamp !== "number" || !Number.isFinite(createdTimestamp)) return tr`varsta necunoscuta`;
  return discordTime(createdTimestamp, "R");
}
