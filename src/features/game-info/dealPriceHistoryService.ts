import type { CollectionDocument } from "../../shared/collectionQueries.js";
import { idIfKnown } from "../../shared/knownIds.js";
import { dateNow, timeNow } from "../../shared/clock.js";
import { parseNumericPrice } from "../../shared/priceParsing.js";
import type { PriceValue } from "../../shared/currencyTypes.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import { numberFrom } from "../../shared/plainValues.js";

interface DailyPriceDoc {
  price?: unknown;
  fetchedAt?: unknown;
}

interface DealPriceSnapshotModelLike {
  bulkWrite: (operations: Array<{
    updateOne: {
      filter: { _id: string };
      update: { $set: DealPriceSnapshotDocument };
      upsert: true;
    };
  }>) => Promise<object>;
  aggregate: (pipeline: Array<{ $match: CollectionDocument<"dealPriceSnapshots"> } | { $group: { _id: object; price: { $min: string }; fetchedAt: { $max: string } } } | { $sort: Record<string, 1> }>) => PromiseLike<DailyPriceDoc[]>;
}

interface DealPriceSnapshotDocument {
  _id: string;
  gameKey: string;
  title: string;
  store: string;
  currency: string;
  price: number;
  fetchedAt: Date;
}

interface DealPriceHistoryDeps {
  DealPriceSnapshotModel: DealPriceSnapshotModelLike;
}

export interface DealPricePoint {
  price: number;
  at: Date;
}

export interface DealPriceHistorySummary {
  sampleCount: number;
  historicalMin: number | null;
  recentMedian: number | null;
  confidence: "low" | "medium" | "high";
}

const HOUR_MS = 60 * 60_000;
const RECENT_MEDIAN_WINDOW_MS = 90 * 24 * HOUR_MS;

function medianOf(sorted: readonly number[]): number | null {
  const middle = Math.floor(sorted.length / 2);
  const [upper, lower] = [sorted[middle], sorted.length % 2 === 0 ? sorted[middle - 1] : sorted[middle]];
  return lower === undefined || upper === undefined ? null : (lower + upper) / 2;
}

function numericPrice(value: PriceValue | undefined): number | null {
  const parsed = parseNumericPrice(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

function normalizeIdentity(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 160);
}

export function dealPriceSeriesIdentity(deal: DealInfo, fallbackCurrency: string): { gameKey: string; store: string; currency: string } | null {
  const identity = idIfKnown(deal.appId ?? deal.steamAppID ?? deal.id ?? deal.title);
  const gameKey = identity && normalizeIdentity(identity);
  if (!gameKey) return null;
  return {
    gameKey,
    store: normalizeIdentity(String(deal.store || "unknown")) || "unknown",
    currency: String(deal.currency || fallbackCurrency).trim().toUpperCase()
  };
}

function snapshotId(identity: { gameKey: string; store: string; currency: string }, at: Date): string {
  return `${identity.gameKey}:${identity.store}:${identity.currency}:${Math.floor(at.getTime() / HOUR_MS)}`;
}

export function summarizeDealPriceHistory(points: readonly DealPricePoint[]): DealPriceHistorySummary {
  const valid = points.filter(point => Number.isFinite(point.price) && point.price >= 0).sort((left, right) => left.price - right.price);
  const prices = valid.map(point => point.price);
  if (!prices.length) return { sampleCount: 0, historicalMin: null, recentMedian: null, confidence: "low" };
  const newestAt = valid.reduce((newest, point) => Math.max(newest, point.at.getTime()), Number.NEGATIVE_INFINITY);
  const recentMedian = medianOf(valid.filter(point => newestAt - point.at.getTime() <= RECENT_MEDIAN_WINDOW_MS).map(point => point.price));
  return {
    sampleCount: prices.length,
    historicalMin: prices[0] ?? null,
    recentMedian,
    confidence: prices.length >= 12 ? "high" : prices.length >= 3 ? "medium" : "low"
  };
}

const LOWEST_PRICE_WINDOW_MS = 365 * 24 * HOUR_MS;

export async function withLowestSeenPrice(
  readHistory: (deal: DealInfo, fallbackCurrency: string, since: Date) => Promise<DealPricePoint[]>,
  deal: DealInfo,
  currency: string
): Promise<DealInfo> {
  const current = numericPrice(deal.salePrice);
  if (!current) return deal;
  const history = summarizeDealPriceHistory(await readHistory(deal, currency, new Date(timeNow() - LOWEST_PRICE_WINDOW_MS)));
  if (history.confidence === "low" || history.historicalMin === null) return deal;
  return { ...deal, lowestSeen: { price: Math.min(current, history.historicalMin), isCurrent: current <= history.historicalMin, days: history.sampleCount } };
}

export function createDealPriceHistoryService(deps: DealPriceHistoryDeps) {
  async function recordDealPriceSnapshots(deals: readonly DealInfo[], fallbackCurrency: string, at = dateNow()): Promise<number> {
    const documents = deals.flatMap(deal => {
      const identity = dealPriceSeriesIdentity(deal, fallbackCurrency);
      const price = numericPrice(deal.salePrice);
      if (!identity || price === null || !identity.currency) return [];
      const document: DealPriceSnapshotDocument = {
        _id: snapshotId(identity, at),
        ...identity,
        title: String(deal.title || ""),
        price,
        fetchedAt: at
      };
      return [document];
    });
    if (!documents.length) return 0;
    await deps.DealPriceSnapshotModel.bulkWrite(documents.map(document => ({
      updateOne: {
        filter: { _id: document._id },
        update: { $set: document },
        upsert: true
      }
    })));
    return documents.length;
  }

  async function readDealPriceHistory(deal: DealInfo, fallbackCurrency: string, since: Date): Promise<DealPricePoint[]> {
    const identity = dealPriceSeriesIdentity(deal, fallbackCurrency);
    if (!identity) return [];
    const days = await deps.DealPriceSnapshotModel.aggregate([
      { $match: { ...identity, fetchedAt: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$fetchedAt" } },
          price: { $min: "$price" },
          fetchedAt: { $max: "$fetchedAt" }
        }
      },
      { $sort: { fetchedAt: 1 } }
    ]);
    return days.flatMap(day => {
      const price = numberFrom(day.price);
      return day.fetchedAt instanceof Date && Number.isFinite(price) && price >= 0 ? [{ price, at: day.fetchedAt }] : [];
    });
  }

  return { recordDealPriceSnapshots, readDealPriceHistory };
}
