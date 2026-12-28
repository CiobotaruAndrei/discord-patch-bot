
type MongoWriteResult = WriteCounts;
interface GuildModelLike {
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, opts?: Record<string, unknown>): Promise<MongoWriteResult>;
  exists(filter: Record<string, unknown>): Promise<{ _id: unknown } | null>;
}
type WithMongoRetry = <T>(fn: () => Promise<T>, opts?: { label?: string; retries?: number }) => Promise<T>;
import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { PriceAlertRule } from "./notificationTypes.js";
import { createdDocument } from "../../shared/persistenceOutcome.js";
import { CHANNEL_LOSS_SPECS, stopModuleAfterChannelLoss, type ChannelLossSpec } from "./channelLoss.js";
import { dlcSeenDedupKey, type SeenDlcEntry } from "./seenDlcKeys.js";
type MongoFilter = Record<string, unknown>;
type MongoUpdate = Record<string, unknown>;
type MongoProjection = Record<string, unknown>;
type MongoQueryOptions = Record<string, unknown>;

interface GuildSeenDiscountModelLike {
  updateOne(filter: MongoFilter, update: MongoUpdate, opts?: MongoQueryOptions): Promise<{ upsertedCount?: number; matchedCount?: number }>;
  deleteOne(filter: MongoFilter): Promise<{ deletedCount?: number }>;
  updateMany(filter: MongoFilter, update: MongoUpdate): Promise<unknown>;
  find(filter: MongoFilter, projection?: MongoProjection): { lean(): Promise<Array<{ dealHash?: unknown; seenAt?: unknown }>> };
  bulkWrite(ops: unknown[], opts?: MongoQueryOptions): Promise<unknown>;
}

interface GuildSeenUpdateModelLike {
  find(filter: MongoFilter, projection?: MongoProjection, opts?: MongoQueryOptions): { lean(): Promise<Array<{ gameKey?: unknown; updateId?: unknown; publishedAt?: unknown }>> };
  updateOne(filter: MongoFilter, update: MongoUpdate, opts?: MongoQueryOptions): Promise<{ upsertedCount?: number; matchedCount?: number }>;
  deleteOne(filter: MongoFilter): Promise<{ deletedCount?: number }>;
  bulkWrite(ops: unknown[], opts?: MongoQueryOptions): Promise<unknown>;
}

interface GuildSeenDlcModelLike {
  updateOne(filter: MongoFilter, update: MongoUpdate, opts?: MongoQueryOptions): Promise<{ upsertedCount?: number; matchedCount?: number }>;
  deleteOne(filter: MongoFilter): Promise<{ deletedCount?: number }>;
  find(filter: MongoFilter, projection?: MongoProjection): { lean(): Promise<Array<{ gameKey?: unknown; dlcKey?: unknown }>> };
  bulkWrite(ops: unknown[], opts?: MongoQueryOptions): Promise<unknown>;
}

const LATE_DISCOVERY_MARGIN_MS = 3 * 24 * 60 * 60_000;
const SEEN_DISCOUNT_REFRESH_MS = 7 * 24 * 60 * 60_000;

export interface SeenUpdateEntry {
  gameKey: string;
  updateId: string;
  publishedAt?: string | Date | null;
  aliasIds?: readonly string[];
}

function otherIds(updateId: string, aliasIds: readonly string[] | undefined): string[] {
  return Array.from(new Set(aliasIds ?? [])).filter(aliasId => aliasId && aliasId !== updateId);
}

function publicationDate(value: string | Date | null | undefined): Date | null {
  const publishedMs = new Date(value || Number.NaN).getTime();
  return Number.isFinite(publishedMs) ? new Date(Math.min(publishedMs, Date.now())) : null;
}

function firstSeenUpdate(guildId: string, entry: SeenUpdateEntry): Record<string, unknown> {
  const publishedAt = publicationDate(entry.publishedAt);
  return { guildId, gameKey: entry.gameKey, updateId: entry.updateId, seenAt: new Date(), ...(publishedAt ? { publishedAt } : {}) };
}

export interface SeenRepositoryDeps {
  GuildModel: GuildModelLike;
  GuildSeenDiscountModel: GuildSeenDiscountModelLike;
  GuildSeenUpdateModel: GuildSeenUpdateModelLike;
  GuildSeenDlcModel: GuildSeenDlcModelLike;
  withMongoRetry: WithMongoRetry;
  SEEN_PER_GAME_LIMIT: number;
  DEALS_HISTORY_LIMIT: number;
  OP_UPDATE_OPTS: Record<string, unknown>;
  adminAlert?: (kind: string, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string) => Promise<unknown>;
}

export interface SeenRepository {
  claimSeenUpdate(guildId: string, channelId: string, gameKey: string, updateId: string, publishedAt?: string | Date | null, aliasIds?: readonly string[]): Promise<MongoWriteResult>;
  rollbackSeenUpdate(guildId: string, gameKey: string, updateId: string, aliasIds?: readonly string[]): Promise<MongoWriteResult>;
  seedSeenUpdates(guildId: string, entries: SeenUpdateEntry[]): Promise<void>;
  loadSeenUpdates(guildId: string, candidates: readonly SeenUpdateEntry[]): Promise<SeenUpdateEntry[]>;
  disableUpdatesForChannelError(guildId: string, channelId: string, message: string): Promise<MongoWriteResult>;
  claimSeenDiscount(guildId: string, channelId: string, hash: string): Promise<MongoWriteResult>;
  rollbackSeenDiscount(guildId: string, hash: string): Promise<MongoWriteResult>;
  seedSeenDiscounts(guildId: string, hashes: string[]): Promise<void>;
  loadSeenDiscountHashes(guildId: string, candidateHashes?: string[]): Promise<string[]>;
  disableDiscountsForChannelError(guildId: string, channelId: string, message: string): Promise<MongoWriteResult>;
  claimSeenDlc(guildId: string, channelId: string, gameKey: string, dlcKey: string): Promise<MongoWriteResult>;
  rollbackSeenDlc(guildId: string, gameKey: string, dlcKey: string): Promise<MongoWriteResult>;
  seedSeenDlcs(guildId: string, entries: Array<{ gameKey: string; dlcKey: string }>): Promise<void>;
  loadSeenDlcs(guildId: string): Promise<SeenDlcEntry[]>;
  disableDlcForChannelError(guildId: string, channelId: string, message: string): Promise<MongoWriteResult>;
  disableDigestForChannelError(guildId: string, channelId: string, message: string): Promise<MongoWriteResult>;
  setSeenHashVersion(guildId: string, field: "seenHashVersionUpdates" | "seenHashVersionDiscounts", version: number): Promise<MongoWriteResult>;
  rollbackTriggeredAlert(guildId: string, alert: PriceAlertRule): Promise<MongoWriteResult>;
}

export function createSeenRepository(deps: SeenRepositoryDeps): SeenRepository {
  const { GuildModel, GuildSeenDiscountModel, GuildSeenUpdateModel, GuildSeenDlcModel, withMongoRetry, OP_UPDATE_OPTS } = deps;

  function disableForChannelError(spec: ChannelLossSpec, guildId: string, channelId: string, message: string): Promise<MongoWriteResult> {
    return stopModuleAfterChannelLoss({ GuildModel, adminAlert: deps.adminAlert, updateOptions: OP_UPDATE_OPTS }, spec, guildId, channelId, message);
  }

  async function olderThanKnownUpdates(guildId: string, gameKey: string, updateId: string, publishedAt: string | Date | null | undefined): Promise<boolean> {
    const published = publicationDate(publishedAt);
    if (!published || Date.now() - published.getTime() < LATE_DISCOVERY_MARGIN_MS) return false;
    const [latest] = await withMongoRetry(
      () => GuildSeenUpdateModel.find(
        { guildId, gameKey, updateId: { $ne: updateId }, publishedAt: { $type: "date" } },
        { publishedAt: 1 },
        { sort: { publishedAt: -1 }, limit: 1 }
      ).lean(),
      { label: "claimSeenUpdate:previous" }
    ).catch(() => []);
    return latest?.publishedAt instanceof Date && latest.publishedAt.getTime() - published.getTime() > LATE_DISCOVERY_MARGIN_MS;
  }

  async function markUpdateSeen(guildId: string, entry: SeenUpdateEntry): Promise<boolean> {
    const res = await withMongoRetry(() => GuildSeenUpdateModel.updateOne(
      { guildId, gameKey: entry.gameKey, updateId: entry.updateId },
      { $setOnInsert: firstSeenUpdate(guildId, entry) },
      { upsert: true }
    ), { label: "claimSeenUpdate:seen" });
    return createdDocument(res);
  }

  async function markAliasesSeen(guildId: string, gameKey: string, updateId: string, publishedAt: string | Date | null | undefined, aliasIds: readonly string[]): Promise<boolean> {
    const marked: string[] = [];
    try {
      for (const aliasId of aliasIds) {
        if (await markUpdateSeen(guildId, { gameKey, updateId: aliasId, publishedAt })) marked.push(aliasId);
      }
    } catch (error: unknown) {
      await rollbackSeenUpdate(guildId, gameKey, updateId, marked).catch(() => undefined);
      throw error;
    }
    return marked.length === aliasIds.length;
  }

  async function claimSeenUpdate(guildId: string, channelId: string, gameKey: string, updateId: string, publishedAt?: string | Date | null, aliasIds?: readonly string[]): Promise<MongoWriteResult> {
    const subscribed = await withMongoRetry(() => GuildModel.exists({
      _id: guildId,
      subscribed: true,
      notificationChannelId: channelId,
      updatesInitializing: { $ne: true }
    }), { label: "claimSeenUpdate:guard" });
    if (!subscribed) return { matchedCount: 0 };

    if (!await markUpdateSeen(guildId, { gameKey, updateId, publishedAt })) return { matchedCount: 0 };
    if (!await markAliasesSeen(guildId, gameKey, updateId, publishedAt, otherIds(updateId, aliasIds))) return { matchedCount: 0 };
    return { matchedCount: await olderThanKnownUpdates(guildId, gameKey, updateId, publishedAt) ? 0 : 1 };
  }

  async function rollbackSeenUpdate(guildId: string, gameKey: string, updateId: string, aliasIds?: readonly string[]): Promise<MongoWriteResult> {
    for (const aliasId of otherIds(updateId, aliasIds)) {
      await withMongoRetry(() => GuildSeenUpdateModel.deleteOne({ guildId, gameKey, updateId: aliasId }), { label: "rollbackSeenUpdate:alias" });
    }
    const res = await withMongoRetry(
      () => GuildSeenUpdateModel.deleteOne({ guildId, gameKey, updateId }),
      { label: "rollbackSeenUpdate" }
    );
    return { matchedCount: res.deletedCount ?? 0 };
  }

  async function seedSeenUpdates(guildId: string, entries: SeenUpdateEntry[]): Promise<void> {
    const ops = entries
      .filter(entry => entry && entry.gameKey && entry.updateId)
      .flatMap(entry => [entry, ...otherIds(entry.updateId, entry.aliasIds).map(aliasId => ({ ...entry, updateId: aliasId }))])
      .map(entry => ({
        updateOne: {
          filter: { guildId, gameKey: entry.gameKey, updateId: entry.updateId },
          update: { $setOnInsert: firstSeenUpdate(guildId, entry) },
          upsert: true
        }
      }));
    if (!ops.length) return;
    await withMongoRetry(() => GuildSeenUpdateModel.bulkWrite(ops, { ordered: false }), { label: "seedSeenUpdates" });
  }

  async function loadSeenUpdates(guildId: string, candidates: readonly SeenUpdateEntry[]): Promise<SeenUpdateEntry[]> {
    if (!candidates.length) return [];
    const docs = await withMongoRetry(
      () => GuildSeenUpdateModel.find({
        guildId,
        gameKey: { $in: Array.from(new Set(candidates.map(entry => entry.gameKey))) },
        updateId: { $in: Array.from(new Set(candidates.map(entry => entry.updateId))) }
      }, { gameKey: 1, updateId: 1 }).lean(),
      { label: "loadSeenUpdates" }
    );
    return docs.flatMap(doc => doc.gameKey && doc.updateId ? [{ gameKey: String(doc.gameKey), updateId: String(doc.updateId) }] : []);
  }

  function disableUpdatesForChannelError(guildId: string, channelId: string, message: string): Promise<MongoWriteResult> {
    return disableForChannelError(CHANNEL_LOSS_SPECS.updates, guildId, channelId, message);
  }

  async function claimSeenDiscount(guildId: string, channelId: string, hash: string): Promise<MongoWriteResult> {
    const subscribed = await withMongoRetry(() => GuildModel.exists({
      _id: guildId,
      discountsSubscribed: true,
      discountChannelId: channelId,
      discountsInitializing: { $ne: true }
    }), { label: "claimSeenDiscount:guard" });
    if (!subscribed) return { matchedCount: 0 };

    const res = await withMongoRetry(() => GuildSeenDiscountModel.updateOne(
      { guildId, dealHash: hash },
      { $setOnInsert: { guildId, dealHash: hash, seenAt: new Date() } },
      { upsert: true }
    ), { label: "claimSeenDiscount:seen" });
    return { matchedCount: createdDocument(res) ? 1 : 0 };
  }

  async function rollbackSeenDiscount(guildId: string, hash: string): Promise<MongoWriteResult> {
    const res = await withMongoRetry(
      () => GuildSeenDiscountModel.deleteOne({ guildId, dealHash: hash }),
      { label: "rollbackSeenDiscount" }
    );
    return { matchedCount: res.deletedCount ?? 0 };
  }

  async function seedSeenDiscounts(guildId: string, hashes: string[]): Promise<void> {
    const ops = Array.from(new Set(hashes.filter(hash => typeof hash === "string" && hash.length > 0)))
      .map(hash => ({
        updateOne: {
          filter: { guildId, dealHash: hash },
          update: { $setOnInsert: { guildId, dealHash: hash, seenAt: new Date() } },
          upsert: true
        }
      }));
    if (!ops.length) return;
    await withMongoRetry(() => GuildSeenDiscountModel.bulkWrite(ops, { ordered: false }), { label: "seedSeenDiscounts" });
  }

  async function keepActiveDiscountsSeen(guildId: string, docs: ReadonlyArray<{ dealHash?: unknown; seenAt?: unknown }>): Promise<void> {
    const staleBefore = new Date(Date.now() - SEEN_DISCOUNT_REFRESH_MS);
    const stale = docs.flatMap(doc => doc.seenAt instanceof Date && doc.seenAt < staleBefore ? [String(doc.dealHash)] : []);
    if (!stale.length) return;
    await withMongoRetry(
      () => GuildSeenDiscountModel.updateMany({ guildId, dealHash: { $in: stale } }, { $set: { seenAt: new Date() } }),
      { label: "keepActiveDiscountsSeen" }
    ).catch(() => undefined);
  }

  async function loadSeenDiscountHashes(guildId: string, candidateHashes?: string[]): Promise<string[]> {
    const filter: Record<string, unknown> = { guildId };
    if (Array.isArray(candidateHashes)) {
      const unique = Array.from(new Set(candidateHashes.filter(hash => typeof hash === "string" && hash.length > 0)));
      if (!unique.length) return [];
      filter.dealHash = { $in: unique };
    }
    const docs = await withMongoRetry(
      () => GuildSeenDiscountModel.find(filter, { dealHash: 1, seenAt: 1 }).lean(),
      { label: "loadSeenDiscountHashes" }
    );
    if (Array.isArray(candidateHashes)) await keepActiveDiscountsSeen(guildId, docs);
    return docs.map(doc => String(doc.dealHash || "")).filter(Boolean);
  }

  function disableDiscountsForChannelError(guildId: string, channelId: string, message: string): Promise<MongoWriteResult> {
    return disableForChannelError(CHANNEL_LOSS_SPECS.discounts, guildId, channelId, message);
  }

  async function claimSeenDlc(guildId: string, channelId: string, gameKey: string, dlcKey: string): Promise<MongoWriteResult> {
    const subscribed = await withMongoRetry(() => GuildModel.exists({
      _id: guildId,
      dlcSubscribed: true,
      dlcChannelId: channelId,
      dlcInitializing: { $ne: true }
    }), { label: "claimSeenDlc:guard" });
    if (!subscribed) return { matchedCount: 0 };

    const res = await withMongoRetry(() => GuildSeenDlcModel.updateOne(
      { guildId, gameKey, dlcKey },
      { $setOnInsert: { guildId, gameKey, dlcKey, seenAt: new Date() } },
      { upsert: true }
    ), { label: "claimSeenDlc:seen" });
    return { matchedCount: createdDocument(res) ? 1 : 0 };
  }

  async function seedSeenDlcs(guildId: string, entries: Array<{ gameKey: string; dlcKey: string }>): Promise<void> {
    const seen = new Set<string>();
    const ops = entries
      .filter(entry => entry && entry.gameKey && entry.dlcKey && !seen.has(dlcSeenDedupKey(entry.gameKey, entry.dlcKey)) && seen.add(dlcSeenDedupKey(entry.gameKey, entry.dlcKey)))
      .map(entry => ({
        updateOne: {
          filter: { guildId, gameKey: entry.gameKey, dlcKey: entry.dlcKey },
          update: { $setOnInsert: { guildId, gameKey: entry.gameKey, dlcKey: entry.dlcKey, seenAt: new Date() } },
          upsert: true
        }
      }));
    if (!ops.length) return;
    await withMongoRetry(() => GuildSeenDlcModel.bulkWrite(ops, { ordered: false }), { label: "seedSeenDlcs" });
  }

  async function loadSeenDlcs(guildId: string): Promise<SeenDlcEntry[]> {
    const docs = await withMongoRetry(
      () => GuildSeenDlcModel.find({ guildId }, { gameKey: 1, dlcKey: 1 }).lean(),
      { label: "loadSeenDlcs" }
    );
    return docs.flatMap(doc => doc.gameKey && doc.dlcKey ? [{ gameKey: String(doc.gameKey), dlcKey: String(doc.dlcKey) }] : []);
  }

  async function rollbackSeenDlc(guildId: string, gameKey: string, dlcKey: string): Promise<MongoWriteResult> {
    const res = await withMongoRetry(
      () => GuildSeenDlcModel.deleteOne({ guildId, gameKey, dlcKey }),
      { label: "rollbackSeenDlc" }
    );
    return { matchedCount: res.deletedCount ?? 0 };
  }

  function disableDlcForChannelError(guildId: string, channelId: string, message: string): Promise<MongoWriteResult> {
    return disableForChannelError(CHANNEL_LOSS_SPECS.dlc, guildId, channelId, message);
  }

  function disableDigestForChannelError(guildId: string, channelId: string, message: string): Promise<MongoWriteResult> {
    return disableForChannelError(CHANNEL_LOSS_SPECS.digest, guildId, channelId, message);
  }

  async function setSeenHashVersion(guildId: string, field: "seenHashVersionUpdates" | "seenHashVersionDiscounts", version: number): Promise<MongoWriteResult> {
    return withMongoRetry(
      () => GuildModel.updateOne({ _id: guildId }, { $set: { [field]: version } }, OP_UPDATE_OPTS),
      { label: "setSeenHashVersion" }
    );
  }

  async function rollbackTriggeredAlert(guildId: string, alert: PriceAlertRule): Promise<MongoWriteResult> {
    return GuildModel.updateOne(
      { _id: guildId },
      { $set: { "priceAlerts.$[alert].triggeredAt": null } },
      {
        ...OP_UPDATE_OPTS,
        arrayFilters: [{ "alert.gameKey": alert.gameKey, "alert.currency": alert.currency }]
      }
    );
  }

  return {
    claimSeenUpdate,
    rollbackSeenUpdate,
    seedSeenUpdates,
    loadSeenUpdates,
    disableUpdatesForChannelError,
    claimSeenDiscount,
    rollbackSeenDiscount,
    seedSeenDiscounts,
    loadSeenDiscountHashes,
    disableDiscountsForChannelError,
    claimSeenDlc,
    rollbackSeenDlc,
    seedSeenDlcs,
    loadSeenDlcs,
    disableDlcForChannelError,
    disableDigestForChannelError,
    setSeenHashVersion,
    rollbackTriggeredAlert
  };
}
