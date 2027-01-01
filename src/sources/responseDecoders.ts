"use strict";

import { z } from "zod";
import type { SteamSearchItem } from "./sourceTypes.js";
import type { SteamAppDetailsSummary } from "./sourceApis.js";

const SteamSearchItemSchema = z.object({ name: z.string().optional(), type: z.string().optional() }).passthrough();
const SteamSearchResponseSchema = z.object({ items: z.array(SteamSearchItemSchema).optional() }).passthrough();
const SteamDetailsSummarySchema = z.object({
  type: z.string().optional(),
  name: z.string().optional(),
  header_image: z.string().optional(),
  is_free: z.boolean().optional(),
  platforms: z.object({ windows: z.boolean().optional(), mac: z.boolean().optional(), linux: z.boolean().optional() }).optional(),
  categories: z.array(z.object({ id: z.number().optional(), description: z.string().optional() })).optional(),
  genres: z.array(z.object({ id: z.string().optional(), description: z.string().optional() })).optional(),
  pc_requirements: z.union([z.string(), z.array(z.string()), z.object({ minimum: z.string().optional(), recommended: z.string().optional() }), z.null()]).optional(),
  price_overview: z.object({ initial: z.number(), final: z.number(), discount_percent: z.number(), currency: z.string().optional(), final_formatted: z.string().optional() }).nullable().optional(),
  release_date: z.object({ coming_soon: z.boolean().optional(), date: z.string().optional() }).optional()
}).passthrough();
const SteamDetailsResponseSchema = z.record(z.string(), z.object({ data: SteamDetailsSummarySchema.optional() }).optional());

export function decodeSteamSearchResponse(value: unknown): { items?: SteamSearchItem[] | undefined } {
  const parsed = SteamSearchResponseSchema.safeParse(value);
  if (!parsed.success) return {};
  return { ...parsed.data, items: parsed.data.items?.map(item => ({ ...item })) };
}

export function decodeSteamDetailsResponse(value: unknown): Record<string, { data?: SteamAppDetailsSummary | undefined } | undefined> {
  const parsed = SteamDetailsResponseSchema.safeParse(value);
  if (!parsed.success) return {};
  const result: Record<string, { data?: SteamAppDetailsSummary | undefined } | undefined> = {};
  Object.entries(parsed.data).forEach(([key, entry]) => { result[key] = entry; });
  return result;
}

const SteamPriceBatchEntrySchema = z.object({
  data: z.object({
    price_overview: z.object({ currency: z.string(), initial: z.number(), final: z.number(), discount_percent: z.number() })
  })
});

export interface SteamAppPrice {
  appId: string;
  currency: string;
  initial: number;
  final: number;
  discountPercent: number;
}

export function decodeSteamPriceBatch(value: unknown): SteamAppPrice[] {
  const entries = z.record(z.string(), z.unknown()).safeParse(value);
  if (!entries.success) throw new Error("Raspuns Steam appdetails invalid pentru lista de preturi");
  return Object.entries(entries.data).flatMap(([appId, entry]) => {
    const parsed = SteamPriceBatchEntrySchema.safeParse(entry);
    if (!parsed.success) return [];
    const { currency, initial, final, discount_percent } = parsed.data.data.price_overview;
    return [{ appId, currency: currency.toUpperCase(), initial, final, discountPercent: discount_percent }];
  });
}

const GogMoneySchema = z.object({ amount: z.string(), currency: z.string() });
const GogProductSchema = z.object({
  id: z.string().min(1),
  slug: z.string().regex(/^[a-z0-9_-]+$/i),
  title: z.string().min(1),
  coverHorizontal: z.string().nullable().optional(),
  price: z.object({ finalMoney: GogMoneySchema, baseMoney: GogMoneySchema }),
  reviewsRating: z.number().nullable().optional(),
  reviewsCount: z.number().nullable().optional()
});
export type GogProduct = z.infer<typeof GogProductSchema>;

export function decodeGogCatalog(value: unknown): GogProduct[] {
  const catalog = z.object({ products: z.array(z.unknown()) }).safeParse(value);
  if (!catalog.success) throw new Error("Raspuns GOG catalog invalid");
  const products = catalog.data.products.flatMap(product => {
    const parsed = GogProductSchema.safeParse(product);
    return parsed.success ? [parsed.data] : [];
  });
  if (catalog.data.products.length && !products.length) throw new Error("Niciun produs GOG nu mai are forma asteptata");
  return products;
}

const EpicPromotionWindowSchema = z.object({ startDate: z.string().nullable().optional(), endDate: z.string().nullable().optional() });
const EpicPageMappingSchema = z.object({ pageSlug: z.string().nullable().optional() });
const EpicFreePromotionSchema = z.object({
  id: z.string(),
  title: z.string(),
  productSlug: z.string().nullable().optional(),
  urlSlug: z.string().nullable().optional(),
  keyImages: z.array(z.object({ type: z.string().nullable().optional(), url: z.string().nullable().optional() })).nullable().optional(),
  offerMappings: z.array(EpicPageMappingSchema).nullable().optional(),
  catalogNs: z.object({ mappings: z.array(EpicPageMappingSchema).nullable().optional() }).nullable().optional(),
  price: z.object({ totalPrice: z.object({ discountPrice: z.number(), originalPrice: z.number(), currencyCode: z.string().optional() }) }),
  promotions: z.object({ promotionalOffers: z.array(z.object({ promotionalOffers: z.array(EpicPromotionWindowSchema) })).nullable().optional() }).nullable().optional()
});
export type EpicFreePromotion = z.infer<typeof EpicFreePromotionSchema>;
const EpicFreePromotionsSchema = z.object({
  data: z.object({ Catalog: z.object({ searchStore: z.object({ elements: z.array(z.unknown()) }) }) })
});

export function decodeEpicFreePromotions(value: unknown): EpicFreePromotion[] {
  const parsed = EpicFreePromotionsSchema.safeParse(value);
  if (!parsed.success) return [];
  return parsed.data.data.Catalog.searchStore.elements.flatMap(element => {
    const promotion = EpicFreePromotionSchema.safeParse(element);
    return promotion.success ? [promotion.data] : [];
  });
}

export interface EpicStoreElement {
  id?: string | null | undefined; title?: string | null | undefined; urlSlug?: string | null | undefined;
  keyImages?: Array<{ type?: string | null | undefined; url?: string | null | undefined }> | null | undefined;
  price?: { totalPrice?: { discountPrice?: number | null | undefined; originalPrice?: number | null | undefined; currencyCode?: string | null | undefined } | null | undefined } | null | undefined;
  promotions?: { promotionalOffers?: Array<{ promotionalOffers?: Array<{ endDate?: string | null | undefined }> | null | undefined }> | null | undefined } | null | undefined;
}

export interface EpicGraphqlResponse {
  data?: { Catalog?: { searchStore?: { elements?: Array<EpicStoreElement | null> | null | undefined } | null | undefined } | null | undefined } | null | undefined;
}

export interface FortnitePost { slug?: string | undefined; title?: string | undefined; shareDescription?: string | undefined; date?: string | undefined; }
export interface FortniteBlogResponse { blogList?: FortnitePost[] | undefined; }

const EpicElementSchema = z.object({
  id: z.string().nullable().optional(), title: z.string().nullable().optional(), urlSlug: z.string().nullable().optional(),
  keyImages: z.array(z.object({ type: z.string().nullable().optional(), url: z.string().nullable().optional() })).nullable().optional(),
  price: z.object({ totalPrice: z.object({ discountPrice: z.number().nullable().optional(), originalPrice: z.number().nullable().optional(), currencyCode: z.string().nullable().optional() }).nullable().optional() }).nullable().optional(),
  promotions: z.object({ promotionalOffers: z.array(z.object({ promotionalOffers: z.array(z.object({ endDate: z.string().nullable().optional() })).nullable().optional() })).nullable().optional() }).nullable().optional()
}).passthrough();

const EpicGraphqlResponseSchema = z.object({ data: z.object({ Catalog: z.object({ searchStore: z.object({ elements: z.array(EpicElementSchema.nullable().catch(null)).nullable().optional() }).nullable().optional() }).nullable().optional() }).nullable().optional() }).passthrough();

export function decodeEpicGraphqlResponse(value: unknown, onInvalid?: (issues: string) => void): EpicGraphqlResponse {
  const parsed = EpicGraphqlResponseSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  if (onInvalid) {
    const summary = parsed.error.issues.slice(0, 3).map(issue => `${issue.path.join(".") || "<root>"}: ${issue.message}`).join("; ");
    onInvalid(summary);
  }
  return {};
}

const FortniteBlogResponseSchema = z.object({ blogList: z.array(z.object({ slug: z.string().optional(), title: z.string().optional(), shareDescription: z.string().optional(), date: z.string().optional() }).passthrough()).optional() }).passthrough();

export function decodeFortniteBlogResponse(value: unknown): FortniteBlogResponse {
  const parsed = FortniteBlogResponseSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

const SteamReviewSchema = z.object({
  response: z.object({
    query_summary: z.object({
      total_reviews: z.number().optional(),
      total_positive: z.number().optional()
    }).optional()
  }).optional()
}).passthrough();

const SteamSpecialItemSchema = z.object({
  id: z.union([z.string(), z.number()]),
  type: z.number().nullable().optional(),
  name: z.string().nullable().optional(),
  original_price: z.number().nullable().optional(),
  final_price: z.number().nullable().optional(),
  discount_percent: z.number().nullable().optional(),
  discount_expiration: z.number().int().positive().max(8_000_000_000).nullable().optional().catch(null),
  header_image: z.string().nullable().optional(),
  currency: z.string().nullable().optional()
}).passthrough();

const SteamFeaturedCategoriesSchema = z.object({
  specials: z.object({ items: z.array(z.unknown()) })
});

const MinecraftManifestSchema = z.object({
  latest: z.object({ release: z.string().optional() }).optional(),
  versions: z.array(z.object({ id: z.string().optional(), releaseTime: z.string().optional() })).optional()
}).passthrough();

const RobloxVersionSchema = z.object({
  version: z.string().optional(),
  clientVersionUpload: z.string().optional()
}).passthrough();

const SteamNewsItemSchema = z.object({
  gid: z.unknown().optional(),
  title: z.string().optional(),
  url: z.string().optional(),
  contents: z.string().optional(),
  tags: z.unknown().optional(),
  feed_type: z.number().optional(),
  feedname: z.string().optional(),
  date: z.unknown().optional()
}).passthrough();

const SteamNewsSchema = z.object({
  appnews: z.object({ newsitems: z.array(SteamNewsItemSchema).optional() }).optional()
}).passthrough();

export function decodeSteamReviewResponse(value: unknown): z.infer<typeof SteamReviewSchema> {
  const parsed = SteamReviewSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

export function decodeSteamSpecials(value: unknown): z.infer<typeof SteamSpecialItemSchema>[] {
  const parsed = SteamFeaturedCategoriesSchema.safeParse(value);
  if (!parsed.success) throw new Error("Raspuns Steam featuredcategories invalid");
  const { items } = parsed.data.specials;
  const readable = items.flatMap(item => {
    const special = SteamSpecialItemSchema.safeParse(item);
    return special.success ? [special.data] : [];
  });
  if (items.length && !readable.length) throw new Error("Nicio reducere Steam nu mai are forma asteptata");
  return readable;
}

export function decodeMinecraftManifest(value: unknown): z.infer<typeof MinecraftManifestSchema> {
  const parsed = MinecraftManifestSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

export function decodeRobloxVersion(value: unknown): z.infer<typeof RobloxVersionSchema> {
  const parsed = RobloxVersionSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

export function decodeSteamNewsResponse(value: unknown): z.infer<typeof SteamNewsSchema> {
  const parsed = SteamNewsSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

const StatusPageSchema = z.object({
  status: z.object({ description: z.string().optional(), indicator: z.string().optional() }).optional()
}).passthrough();

export function decodeStatusPageResponse(value: unknown): z.infer<typeof StatusPageSchema> {
  const parsed = StatusPageSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

const HostedStatusSchema = z.object({
  result: z.object({
    status_overall: z.object({ status: z.string().optional(), status_code: z.number().optional() }).optional()
  }).optional()
}).passthrough();

export function decodeHostedStatusResponse(value: unknown): { status?: string | undefined; status_code?: number | undefined } {
  const parsed = HostedStatusSchema.safeParse(value);
  return parsed.success ? parsed.data.result?.status_overall ?? {} : {};
}
