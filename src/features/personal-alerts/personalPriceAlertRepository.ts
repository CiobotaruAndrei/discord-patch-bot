import type { CollectionDocument, CollectionFilter, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import { idIfKnown } from "../../shared/knownIds.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import type { PriceAlertRule } from "../guild-config/notificationSettingsTypes.js";
import { dateNow } from "../../shared/clock.js";
import { memberOf, dateOrNull, isRecord, listOf, textOf } from "../../shared/unknownValues.js";
import { normalizeGameTitle } from "../../shared/gameTitleMatching.js";
import { BOT_LANGUAGES, type BotLanguage } from "../../shared/language/botLanguage.js";
import { numberFrom, textFrom } from "../../shared/plainValues.js";

export const MAX_PERSONAL_PRICE_ALERTS = 25;
const ALERT_LIFETIME_MS = 365 * 86_400_000;

export type PersonalPriceAlert = Pick<PriceAlertRule, "gameKey" | "gameName" | "threshold" | "currency"> & {
  _id: string;
  userId: string;
  appId: string;
  aliases: string[];
  language: BotLanguage;
  createdAt: Date;
  pausedAt: Date | null;
};

export function personalAlertItemKey(alert: Pick<PersonalPriceAlert, "_id" | "createdAt">): string {
  return `${alert._id}:${alert.createdAt.getTime()}`;
}

export interface PersonalPriceAlertModelLike {
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"personalPriceAlerts", Filter>) => { sort: (spec: CollectionSort<"personalPriceAlerts">) => { lean: () => PromiseLike<readonly unknown[]> } };
  updateMany: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"personalPriceAlerts", Filter>, update: CollectionUpdate<"personalPriceAlerts", Update>) => PromiseLike<unknown>;
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"personalPriceAlerts", Filter>, update: CollectionUpdate<"personalPriceAlerts", Update>, options?: Record<string, unknown>) => PromiseLike<unknown>;
  deleteOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"personalPriceAlerts", Filter>) => PromiseLike<{ deletedCount?: number }>;
}

export interface WatchedGame {
  name: string;
  appId?: string | null | undefined;
  aliases?: readonly string[] | undefined;
}

export function watchedGameKey(game: WatchedGame): string {
  return game.appId ? `steam-${game.appId}` : normalizeGameTitle(game.name).replace(/\s+/g, "-").slice(0, 80);
}

export function watchedGameOf(deal: DealInfo): WatchedGame {
  return { name: String(deal.title ?? ""), appId: idIfKnown(deal.appId || deal.steamAppID) };
}

function decodeAlert(document: unknown): PersonalPriceAlert | null {
  if (!isRecord(document)) return null;
  const createdAt = dateOrNull(document.createdAt);
  const threshold = numberFrom(document.threshold);
  const alert = {
    _id: textOf(document._id),
    userId: textOf(document.userId),
    gameKey: textOf(document.gameKey),
    gameName: textOf(document.gameName),
    currency: textOf(document.currency)
  };
  if (!createdAt || !Number.isFinite(threshold) || Object.values(alert).some(value => !value)) return null;
  return {
    ...alert,
    threshold,
    createdAt,
    appId: textOf(document.appId),
    aliases: listOf(document.aliases).map(textFrom),
    language: memberOf(BOT_LANGUAGES, document.language) ?? BOT_LANGUAGES[0],
    pausedAt: dateOrNull(document.pausedAt)
  };
}

export function createPersonalPriceAlertRepository(model: PersonalPriceAlertModelLike) {
  async function read(filter: CollectionDocument<"personalPriceAlerts">): Promise<PersonalPriceAlert[]> {
    const documents = await model.find(filter).sort({ createdAt: 1 }).lean();
    return documents.flatMap(document => decodeAlert(document) ?? []);
  }

  async function save(input: { userId: string; game: WatchedGame; threshold: number; currency: string; language: BotLanguage }): Promise<void> {
    const gameKey = watchedGameKey(input.game);
    const createdAt = dateNow();
    await model.updateOne({ _id: `${input.userId}:${gameKey}` }, {
      $set: {
        userId: input.userId,
        gameKey,
        gameName: input.game.name,
        appId: input.game.appId ?? "",
        aliases: [...(input.game.aliases ?? [])],
        threshold: input.threshold,
        currency: input.currency,
        language: input.language,
        createdAt,
        pausedAt: null,
        purgeAt: new Date(createdAt.getTime() + ALERT_LIFETIME_MS)
      }
    }, { upsert: true });
    await model.updateMany({ userId: input.userId, pausedAt: { $ne: null } }, { $set: { pausedAt: null } });
  }

  async function finish(alert: PersonalPriceAlert): Promise<void> {
    await model.deleteOne({ _id: alert._id, createdAt: alert.createdAt });
  }

  return {
    ofUser: (userId: string) => read({ userId }),
    active: () => read({ pausedAt: null }),
    activeOfUser: (userId: string) => read({ userId, pausedAt: null }),
    save,
    finish,
    remove: async (userId: string, gameKey: string): Promise<boolean> => (await model.deleteOne({ _id: `${userId}:${gameKey}`, userId })).deletedCount === 1,
    pause: async (userId: string): Promise<void> => {
      await model.updateMany({ userId, pausedAt: null }, { $set: { pausedAt: dateNow() } });
    }
  };
}

