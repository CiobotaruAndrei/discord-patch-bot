import type { GameConfig } from "../../config/configTypes.js";
import type { PriceAlertRule } from "../guild-config/notificationSettingsTypes.js";
import { matchedDocument, modifiedDocuments, type WriteCounts } from "../../shared/persistenceOutcome.js";

interface PriceAlertGuildModelLike {
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | Array<Record<string, unknown>>,
    options?: Record<string, unknown>
  ): Promise<{ matchedCount?: number; modifiedCount?: number }>;
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | Array<Record<string, unknown>>,
    options?: Record<string, unknown>
  ): Promise<{ priceAlerts?: PriceAlertRule[] } | null>;
}

export const MAX_PRICE_ALERTS_PER_GUILD = 25;
export const PRICE_ALERT_MIN_THRESHOLD = 0.01;
export const PRICE_ALERT_MAX_THRESHOLD = 10000;

export function isValidPriceAlertThreshold(value: unknown) {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= PRICE_ALERT_MIN_THRESHOLD
    && value <= PRICE_ALERT_MAX_THRESHOLD;
}

export function buildPriceAlertRule(game: GameConfig, threshold: number, currency: string): PriceAlertRule {
  return {
    gameKey: game.key,
    gameName: game.name,
    appId: typeof game.appId === "string" ? game.appId : "",
    aliases: Array.isArray(game.aliases) ? game.aliases.map(String) : [],
    threshold,
    currency,
    triggeredAt: null,
    lastObservedPrice: null,
    lastObservedAt: null
  };
}

export function buildPriceAlertUpsertPipeline(rule: PriceAlertRule, maxAlerts: number): Array<Record<string, unknown>> {
  return [{
    $set: {
      priceAlerts: {
        $let: {
          vars: {
            kept: {
              $filter: {
                input: { $ifNull: ["$priceAlerts", []] },
                as: "alert",
                cond: {
                  $not: {
                    $and: [
                      { $eq: ["$$alert.gameKey", rule.gameKey] },
                      { $eq: ["$$alert.currency", rule.currency] }
                    ]
                  }
                }
              }
            }
          },
          in: {
            $cond: [
              { $lt: [{ $size: "$$kept" }, maxAlerts] },
              { $concatArrays: ["$$kept", [{ $literal: rule }]] },
              "$$kept"
            ]
          }
        }
      }
    }
  }];
}

export async function upsertPriceAlert(
  GuildModel: PriceAlertGuildModelLike,
  guildId: string,
  rule: PriceAlertRule,
  maxAlerts = MAX_PRICE_ALERTS_PER_GUILD
): Promise<{ saved: boolean }> {
  const updated = await GuildModel.findOneAndUpdate(
    { _id: guildId },
    buildPriceAlertUpsertPipeline(rule, maxAlerts),
    { upsert: true, returnDocument: "after" }
  );
  const saved = (Array.isArray(updated?.priceAlerts) ? updated.priceAlerts : [])
    .some(alert => alert.gameKey === rule.gameKey && alert.currency === rule.currency);
  return { saved };
}

export async function removePriceAlertsForGame(
  GuildModel: PriceAlertGuildModelLike,
  guildId: string,
  gameKey: string
): Promise<number> {
  const result = await GuildModel.updateOne(
    { _id: guildId },
    { $pull: { priceAlerts: { gameKey } } }
  );
  return modifiedDocuments(result);
}

type StoredAlertKey = Pick<PriceAlertRule, "gameKey" | "currency">;
type PriceAlertWriteModel = Pick<PriceAlertGuildModelLike, "updateOne">;

function onlyAlert(alert: StoredAlertKey): { arrayFilters: Array<Record<string, unknown>> } {
  return { arrayFilters: [{ "alert.gameKey": alert.gameKey, "alert.currency": alert.currency }] };
}

const REARMED = { "priceAlerts.$[alert].triggeredAt": null };

export async function saveObservedPrice(
  GuildModel: PriceAlertWriteModel,
  guildId: string,
  alert: StoredAlertKey,
  price: number,
  rearm: boolean
): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        "priceAlerts.$[alert].lastObservedPrice": price,
        "priceAlerts.$[alert].lastObservedAt": new Date(),
        "priceAlerts.$[alert].absentCycles": 0,
        ...(rearm ? REARMED : {})
      }
    },
    onlyAlert(alert)
  );
}

export async function saveAbsentCycles(
  GuildModel: PriceAlertWriteModel,
  guildId: string,
  alert: StoredAlertKey,
  absentCycles: number,
  rearm: boolean
): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $set: { "priceAlerts.$[alert].absentCycles": absentCycles, ...(rearm ? REARMED : {}) } },
    onlyAlert(alert)
  );
}

export async function claimTriggeredAlert(
  GuildModel: PriceAlertWriteModel,
  guildId: string,
  alert: PriceAlertRule,
  price: number,
  store: string | undefined
): Promise<Date | null> {
  const triggeredAt = new Date();
  const result = await GuildModel.updateOne(
    {
      _id: guildId,
      priceAlerts: {
        $elemMatch: { gameKey: alert.gameKey, currency: alert.currency, threshold: alert.threshold, triggeredAt: null }
      }
    },
    {
      $set: {
        "priceAlerts.$.triggeredAt": triggeredAt,
        "priceAlerts.$.triggeredStore": store ?? null,
        "priceAlerts.$.lastObservedPrice": price,
        "priceAlerts.$.lastObservedAt": triggeredAt,
        "priceAlerts.$.absentCycles": 0
      }
    }
  );
  return matchedDocument(result) ? triggeredAt : null;
}

export function releaseTriggeredAlert(
  GuildModel: PriceAlertWriteModel,
  guildId: string,
  alert: StoredAlertKey,
  options: Record<string, unknown>
): Promise<WriteCounts> {
  return GuildModel.updateOne({ _id: guildId }, { $set: REARMED }, { ...options, ...onlyAlert(alert) });
}
