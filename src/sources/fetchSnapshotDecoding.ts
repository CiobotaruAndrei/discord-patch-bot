import type { GameConfig, GameType } from "../config/configTypes.js";
import type { PriceValue } from "../shared/currencyTypes.js";
import type { FetchResult, NormalizedUpdate, SourceFetchOutcome, ValidatedDealInfo } from "./sourceTypes.js";
import { isRecord, memberOf, textOrNull } from "../shared/unknownValues.js";

const GAME_TYPES = ["steam", "minecraft", "epic_games", "roblox", "listing_based", "nvidia", "amd", "intel", "rss"] as const satisfies readonly GameType[];
const FETCH_OUTCOMES = ["ok", "no-update", "transient-error", "permanent-error", "schema-drift", "rate-limited"] as const satisfies readonly SourceFetchOutcome[];

function nonEmptyText(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function optionalText(value: unknown): { value: string } | null {
  return typeof value === "string" ? { value } : null;
}

function optionalNumber(value: unknown): { value: number } | null {
  return typeof value === "number" && Number.isFinite(value) ? { value } : null;
}

function textList(value: unknown): readonly string[] | null {
  return Array.isArray(value) ? value.flatMap(entry => typeof entry === "string" ? [entry] : []) : null;
}

function priceValue(value: unknown): PriceValue | null {
  return typeof value === "string" || typeof value === "number" ? value : null;
}

function savingsValue(value: unknown): PriceValue | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return value.trim() && Number.isFinite(Number(value)) ? value : null;
  return null;
}

function snapshotGame(value: unknown): GameConfig | null {
  if (!isRecord(value)) return null;
  const key = nonEmptyText(value.key);
  const name = optionalText(value.name);
  if (key === null || name === null) return null;
  const type = memberOf(GAME_TYPES, value.type);
  const appId = optionalText(value.appId);
  const thumbnail = optionalText(value.thumbnail);
  const url = optionalText(value.url);
  const aliases = textList(value.aliases);
  return {
    key,
    name: name.value,
    ...(type ? { type } : {}),
    ...(appId ? { appId: appId.value } : {}),
    ...(thumbnail ? { thumbnail: thumbnail.value } : {}),
    ...(url ? { url: url.value } : {}),
    ...(aliases ? { aliases } : {})
  };
}

function snapshotUpdate(value: unknown): NormalizedUpdate | null {
  if (!isRecord(value)) return null;
  const id = nonEmptyText(value.id);
  if (id === null) return null;
  const aliasIds = textList(value.aliasIds);
  return {
    id,
    title: optionalText(value.title)?.value ?? "",
    link: optionalText(value.link)?.value ?? "",
    excerpt: optionalText(value.excerpt)?.value ?? "",
    fullText: optionalText(value.fullText)?.value ?? "",
    image: textOrNull(value.image),
    thumbnail: textOrNull(value.thumbnail),
    timestamp: optionalText(value.timestamp)?.value ?? "",
    ...(aliasIds?.length ? { aliasIds } : {})
  };
}

export function decodeUpdateFetchSnapshot(item: unknown): FetchResult | null {
  if (!isRecord(item)) return null;
  const game = snapshotGame(item.game);
  if (game === null) return null;
  const latest = item.latest === null || item.latest === undefined ? null : snapshotUpdate(item.latest);
  if (latest === null && item.latest !== null && item.latest !== undefined) return null;
  const outcome = memberOf(FETCH_OUTCOMES, item.outcome);
  return { game, latest, error: textOrNull(item.error), ...(outcome ? { outcome } : {}) };
}

function endsAtValue(value: unknown): string | Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  return typeof value === "string" ? value : null;
}

function convertedPriceValue(value: unknown): { amount: number; currency: string } | null {
  if (!isRecord(value)) return null;
  const amount = optionalNumber(value.amount);
  const currency = nonEmptyText(value.currency);
  return amount && currency ? { amount: amount.value, currency } : null;
}

export function decodePendingDiscountSnapshot(snapshot: unknown): ValidatedDealInfo | null {
  if (!isRecord(snapshot)) return null;
  const title = nonEmptyText(snapshot.title);
  const store = nonEmptyText(snapshot.store);
  const link = optionalText(snapshot.link);
  const salePrice = priceValue(snapshot.salePrice);
  const normalPrice = priceValue(snapshot.normalPrice);
  const savings = savingsValue(snapshot.savings);
  if (title === null || store === null || link === null || salePrice === null || normalPrice === null || savings === null) return null;
  const id = optionalText(snapshot.id);
  const url = optionalText(snapshot.url);
  const appId = optionalText(snapshot.appId);
  const steamAppID = snapshot.steamAppID === null ? { value: null } : optionalText(snapshot.steamAppID) ?? optionalNumber(snapshot.steamAppID);
  const discountPercent = optionalNumber(snapshot.discountPercent);
  const popularityScore = optionalNumber(snapshot.popularityScore);
  const totalReviews = optionalNumber(snapshot.totalReviews);
  const qualityScore = optionalNumber(snapshot.qualityScore);
  const currency = optionalText(snapshot.currency);
  const convertedPrice = convertedPriceValue(snapshot.convertedPrice);
  const extraDetails = optionalText(snapshot.extraDetails);
  const endDateStr = snapshot.endDateStr === null ? { value: null } : optionalText(snapshot.endDateStr);
  return {
    title,
    store,
    link: link.value,
    salePrice,
    normalPrice,
    savings,
    ...(id ? { id: id.value } : {}),
    ...(url ? { url: url.value } : {}),
    ...(appId ? { appId: appId.value } : {}),
    ...(steamAppID ? { steamAppID: steamAppID.value } : {}),
    ...(discountPercent ? { discountPercent: discountPercent.value } : {}),
    ...(popularityScore ? { popularityScore: popularityScore.value } : {}),
    ...(totalReviews ? { totalReviews: totalReviews.value } : {}),
    ...(qualityScore ? { qualityScore: qualityScore.value } : {}),
    ...(currency ? { currency: currency.value } : {}),
    ...(convertedPrice ? { convertedPrice } : {}),
    ...("image" in snapshot ? { image: textOrNull(snapshot.image) } : {}),
    ...("thumbnail" in snapshot ? { thumbnail: textOrNull(snapshot.thumbnail) } : {}),
    ...("endsAt" in snapshot ? { endsAt: endsAtValue(snapshot.endsAt) } : {}),
    ...(endDateStr ? { endDateStr: endDateStr.value } : {}),
    ...(extraDetails ? { extraDetails: extraDetails.value } : {}),
    ...(typeof snapshot.enriched === "boolean" ? { enriched: snapshot.enriched } : {}),
    ...(snapshot.partialStoreFeed === true ? { partialStoreFeed: true } : {})
  };
}
