"use strict";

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

const ROMANIAN_MONTHS: Readonly<Record<string, string>> = { ian: "Jan", mai: "May", iun: "Jun", iul: "Jul", noi: "Nov" };

function dayFirstTimestamp(value: string): number | null | undefined {
  const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(value);
  if (!match) return undefined;
  const [day, month, year] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() : null;
}

function withEnglishMonth(value: string): string {
  return value.replace(/\b(ian|mai|iun|iul|noi)[a-z]*\b/i, (_name, prefix: string) => ROMANIAN_MONTHS[prefix.toLowerCase()] ?? prefix);
}

function namesExactDay(value: string): boolean {
  const numbers = value.match(/\b\d+/g) ?? [];
  return numbers.length >= (/[a-z]{3}/i.test(value) ? 2 : 3);
}

export function parseReleaseTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const dayFirst = dayFirstTimestamp(value.trim());
  if (dayFirst !== undefined) return dayFirst;
  if (!namesExactDay(value)) return null;
  const parsed = Date.parse(withEnglishMonth(value));
  return Number.isFinite(parsed) ? parsed : null;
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

export default { computeFutureReleaseUpdate, initialFutureReleaseState, parseReleaseTimestamp, FUTURE_RELEASE_THRESHOLD_DAYS };
