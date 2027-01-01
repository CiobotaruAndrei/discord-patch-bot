"use strict";

import { numberFrom } from "../../shared/plainValues.js";

export const FUTURE_RELEASE_THRESHOLD_DAYS = [30, 7, 1] as const;
export type FutureReleaseThresholdDay = (typeof FUTURE_RELEASE_THRESHOLD_DAYS)[number];

const DAY_MS = 86_400_000;

export interface FutureReleaseObservation {
  gameName: string;
  releaseDate?: string | null;
  preorderPrice?: string | null;
  released?: boolean;
}

export interface FutureReleaseGameState {
  baselineDone: boolean;
  notifiedThresholdDays: FutureReleaseThresholdDay[];
  preorderSeen: boolean;
  observedPreorderPrice: string | null;
}

export type FutureReleaseNotification =
  | { kind: "threshold"; gameName: string; days: FutureReleaseThresholdDay; remainingDays: number; releaseDate: string }
  | { kind: "preorder-available"; gameName: string; price: string }
  | { kind: "price-changed"; gameName: string; from: string; to: string }
  | { kind: "preorder-removed"; gameName: string };

export function initialFutureReleaseState(): FutureReleaseGameState {
  return { baselineDone: false, notifiedThresholdDays: [], preorderSeen: false, observedPreorderPrice: null };
}

const MONTHS = ["ian|jan", "feb", "mar", "apr", "mai|may", "iun|jun", "iul|jul", "aug", "sep", "oct", "noi|nov", "dec"]
  .map(prefixes => new RegExp(`^(?:${prefixes})`, "i"));
const DAY_FIRST = /^(\d{1,2})[./\s-]+(\d{1,2})[./\s-]+(\d{4}|\d{2})(?!\d)/;
const YEAR_FIRST = /^(\d{4})[./\s-]+(\d{1,2})[./\s-]+(\d{1,2})(?!\d)/;
const DAY_THEN_MONTH_NAME = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,})\.?,?\s+(\d{4})\b/i;
const MONTH_NAME_THEN_DAY = /\b([a-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i;

function dayStart(year: number, month: number, day: number): number | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() : null;
}

function monthNumber(name: string): number {
  return MONTHS.findIndex(prefix => prefix.test(name)) + 1;
}

export function parseReleaseTimestamp(value: string | null | undefined): number | null {
  const text = (value ?? "").trim();
  const dayFirst = DAY_FIRST.exec(text);
  if (dayFirst) {
    const year = numberFrom(dayFirst[3]);
    return dayStart(year < 100 ? 2000 + year : year, numberFrom(dayFirst[2]), numberFrom(dayFirst[1]));
  }
  const yearFirst = YEAR_FIRST.exec(text);
  if (yearFirst) return dayStart(numberFrom(yearFirst[1]), numberFrom(yearFirst[2]), numberFrom(yearFirst[3]));
  const dayThenMonth = DAY_THEN_MONTH_NAME.exec(text);
  if (dayThenMonth) return dayStart(numberFrom(dayThenMonth[3]), monthNumber(dayThenMonth[2] ?? ""), numberFrom(dayThenMonth[1]));
  const monthThenDay = MONTH_NAME_THEN_DAY.exec(text);
  return monthThenDay ? dayStart(numberFrom(monthThenDay[3]), monthNumber(monthThenDay[1] ?? ""), numberFrom(monthThenDay[2])) : null;
}

function daysUntil(releaseTs: number, now: number): number {
  return (releaseTs - now) / DAY_MS;
}

function crossedThresholds(releaseTs: number | null, now: number): FutureReleaseThresholdDay[] {
  if (releaseTs === null) return [];
  const remaining = daysUntil(releaseTs, now);
  if (remaining < 0) return [];
  return FUTURE_RELEASE_THRESHOLD_DAYS.filter(threshold => remaining <= threshold);
}

function normalizePrice(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return /\d|gratis|gratuit|free/i.test(trimmed) ? trimmed : null;
}

function currencyMark(price: string): string {
  return price.replace(/[\d\s.,]/g, "");
}

function stillCrossed(state: FutureReleaseGameState, releaseTs: number | null, now: number): FutureReleaseThresholdDay[] {
  if (releaseTs === null || releaseTs < now) return state.notifiedThresholdDays;
  const remaining = daysUntil(releaseTs, now);
  return state.notifiedThresholdDays.filter(threshold => remaining <= threshold);
}

export function computeFutureReleaseUpdate(
  observation: FutureReleaseObservation,
  state: FutureReleaseGameState,
  now: number
): { notifications: FutureReleaseNotification[]; nextState: FutureReleaseGameState } {
  const releaseTs = parseReleaseTimestamp(observation.releaseDate);
  const currentPreorder = normalizePrice(observation.preorderPrice);

  if (!state.baselineDone) {
    return {
      notifications: [],
      nextState: {
        baselineDone: true,
        notifiedThresholdDays: crossedThresholds(releaseTs, now),
        preorderSeen: currentPreorder !== null,
        observedPreorderPrice: currentPreorder
      }
    };
  }

  const notifications: FutureReleaseNotification[] = [];
  const notified = new Set<FutureReleaseThresholdDay>(stillCrossed(state, releaseTs, now));

  if (releaseTs !== null && observation.releaseDate) {
    const pending = crossedThresholds(releaseTs, now).filter(threshold => !notified.has(threshold));
    if (pending.length > 0) {
      const nearest = pending.reduce((closest, threshold) => threshold < closest ? threshold : closest);
      for (const threshold of pending) notified.add(threshold);
      notifications.push({ kind: "threshold", gameName: observation.gameName, days: nearest, remainingDays: Math.ceil(daysUntil(releaseTs, now)), releaseDate: observation.releaseDate });
    }
  }

  let preorderSeen = state.preorderSeen;
  let observedPreorderPrice = state.observedPreorderPrice;

  if (!state.preorderSeen && currentPreorder !== null) {
    preorderSeen = true;
    observedPreorderPrice = currentPreorder;
    notifications.push({ kind: "preorder-available", gameName: observation.gameName, price: currentPreorder });
  } else if (state.preorderSeen && currentPreorder === null) {
    preorderSeen = false;
    observedPreorderPrice = null;
    if (observation.released !== true) notifications.push({ kind: "preorder-removed", gameName: observation.gameName });
  } else if (currentPreorder !== null && currentPreorder !== state.observedPreorderPrice) {
    if (state.observedPreorderPrice !== null && currencyMark(currentPreorder) === currencyMark(state.observedPreorderPrice)) {
      notifications.push({ kind: "price-changed", gameName: observation.gameName, from: state.observedPreorderPrice, to: currentPreorder });
    }
    observedPreorderPrice = currentPreorder;
  }

  return {
    notifications,
    nextState: {
      baselineDone: true,
      notifiedThresholdDays: [...notified].sort((a, b) => b - a),
      preorderSeen,
      observedPreorderPrice
    }
  };
}
