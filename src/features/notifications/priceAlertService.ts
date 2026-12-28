"use strict";
import { parseNonNegativePrice } from "../../shared/priceParsing.js";

import { comparableDealPrice, isForeignCurrencyDeal } from "../../domain/deals/comparablePrice.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { PriceValue } from "../../shared/currencyTypes.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { PriceAlertRule } from "./notificationTypes.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import type { NotificationDiscordClient, ResolveOutboundChannelResult } from "./outboundChannel.js";
import { rollbackOrReport, type ReportRollbackFailure } from "./rollbackReporter.js";
import { isSameGameOrEdition, normalizeGameTitle } from "../../shared/gameTitleMatching.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";
import { errorMessage } from "../../shared/errors.js";
import { tr } from "../../shared/language/botLanguage.js";

type Logger = (level: string, context: string, message: string, meta?: unknown) => void;
type MongoWriteResult = WriteCounts;

interface GuildModelLike {
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: Record<string, unknown>
  ): Promise<MongoWriteResult>;
}

type ResolveOutboundChannel = (options: {
  client: NotificationDiscordClient;
  guild: GuildSettings;
  channelId: string | null | undefined;
  context: string;
  disableFn: (guildId: string, channelId: string, message: string) => Promise<MongoWriteResult>;
}) => Promise<ResolveOutboundChannelResult>;

interface PriceAlertServiceDeps {
  GuildModel: GuildModelLike;
  logger: Logger;
  resolveOutboundChannel: ResolveOutboundChannel;
  disableDiscountsForChannelError(guildId: string, channelId: string, message: string): Promise<MongoWriteResult>;
  rollbackTriggeredAlert(guildId: string, alert: PriceAlertRule): Promise<MongoWriteResult>;
  formatPrice(value: PriceValue, currencyCode?: string | null): string;
  sleepIfPositive(ms: number): Promise<void>;
  DISCORD_SEND_DELAY_MS: number;
  rearmAbsentCycles: number;
  reportRollbackFailure?: ReportRollbackFailure;
}

interface TriggeredPriceAlert {
  alert: PriceAlertRule;
  deal: DealInfo;
  price: number;
  triggeredAt: Date;
  embed: Record<string, unknown>;
}


const numericPrice = parseNonNegativePrice;

function comparablePrice(deal: DealInfo, alert: PriceAlertRule): number | null {
  return comparableDealPrice(deal, String(alert.currency || ""));
}

export function isMatchableTitle(title: string): boolean {
  return normalizeGameTitle(title).length >= 3;
}

function dealMatchesPriceAlert(deal: DealInfo, alert: PriceAlertRule): boolean {
  const alertAppId = String(alert.appId || "").trim();
  const dealAppId = String(deal.appId || deal.steamAppID || "").trim();
  if (alertAppId && dealAppId) return alertAppId === dealAppId;
  const title = String(deal.title ?? "");
  const terms = [alert.gameName, alert.gameKey, ...(alert.aliases || [])]
    .map(term => String(term ?? ""))
    .filter(isMatchableTitle);
  return terms.some(term => isSameGameOrEdition(term, title));
}

function cheapestMatchingDeal(deals: DealInfo[], alert: PriceAlertRule): { deal: DealInfo; price: number } | null {
  let selected: { deal: DealInfo; price: number } | null = null;
  for (const deal of deals) {
    if (!dealMatchesPriceAlert(deal, alert)) continue;
    const price = comparablePrice(deal, alert);
    if (price === null) continue;
    if (!selected || price < selected.price) selected = { deal, price };
  }
  return selected;
}

function triggeringStoreUnknown(deals: DealInfo[], alert: PriceAlertRule, missingStores: ReadonlySet<string> | undefined): boolean {
  const store = alert.triggeredStore;
  if (!store || !missingStores?.has(store)) return false;
  return !deals.some(deal => deal.store === store && dealMatchesPriceAlert(deal, alert));
}

function storePriceNote(deal: DealInfo, alert: PriceAlertRule, formatPrice: PriceAlertServiceDeps["formatPrice"]): string {
  const listed = numericPrice(deal.salePrice);
  if (!listed || !isForeignCurrencyDeal(deal, String(alert.currency || ""))) return "";
  return tr` (aproximativ, din ${formatPrice(listed, deal.currency)})`;
}

function buildPriceAlertEmbed(
  alert: PriceAlertRule,
  deal: DealInfo,
  price: number,
  formatPrice: PriceAlertServiceDeps["formatPrice"]
): Record<string, unknown> {
  const link = String(deal.url || deal.link || "");
  const store = String(deal.store || tr`magazin necunoscut`);
  const embed: Record<string, unknown> = {
    title: tr`Alerta de pret: ${alert.gameName}`,
    description: tr`Pretul a ajuns la **${formatPrice(price, alert.currency)}**${storePriceNote(deal, alert, formatPrice)}, la sau sub pragul configurat de **${formatPrice(alert.threshold, alert.currency)}**.`,
    color: 0x2ecc71,
    fields: [
      { name: tr`Magazin`, value: store, inline: true },
      { name: tr`Comanda`, value: `/remove price-alert joc:${alert.gameKey}`, inline: false }
    ],
    timestamp: new Date().toISOString()
  };
  if (link) embed.url = link;
  const image = deal.image || deal.thumbnail;
  if (typeof image === "string" && image) embed.thumbnail = { url: image };
  return embed;
}

function splitIntoChunks<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

export function createPriceAlertService(deps: PriceAlertServiceDeps) {
  const {
    GuildModel, logger, resolveOutboundChannel, disableDiscountsForChannelError,
    rollbackTriggeredAlert, formatPrice, sleepIfPositive, DISCORD_SEND_DELAY_MS, rearmAbsentCycles,
    reportRollbackFailure
  } = deps;

  const rearmThreshold = Math.max(1, Math.floor(rearmAbsentCycles) || 1);

  async function updateObservedPrice(guildId: string, alert: PriceAlertRule, price: number, rearm: boolean): Promise<void> {
    const setDoc: Record<string, unknown> = {
      "priceAlerts.$[alert].lastObservedPrice": price,
      "priceAlerts.$[alert].lastObservedAt": new Date(),
      "priceAlerts.$[alert].absentCycles": 0
    };
    if (rearm) setDoc["priceAlerts.$[alert].triggeredAt"] = null;
    await GuildModel.updateOne(
      { _id: guildId },
      { $set: setDoc },
      { arrayFilters: [{ "alert.gameKey": alert.gameKey, "alert.currency": alert.currency }] }
    );
  }

  async function registerAbsentObservation(guildId: string, alert: PriceAlertRule, nextAbsent: number): Promise<void> {
    const rearm = nextAbsent >= rearmThreshold;
    const setDoc: Record<string, unknown> = {
      "priceAlerts.$[alert].absentCycles": rearm ? 0 : nextAbsent
    };
    if (rearm) setDoc["priceAlerts.$[alert].triggeredAt"] = null;
    await GuildModel.updateOne(
      { _id: guildId },
      { $set: setDoc },
      { arrayFilters: [{ "alert.gameKey": alert.gameKey, "alert.currency": alert.currency }] }
    );
    if (rearm) {
      logger("INFO", "PRICE_ALERT", `Alerta de pret rearmata (jocul ${alert.gameKey} a lipsit ${nextAbsent} cicluri din feed-ul de reduceri) pentru guild ${guildId}`);
    }
  }

  async function claimTrigger(guildId: string, alert: PriceAlertRule, price: number, store: string | undefined): Promise<Date | null> {
    const triggeredAt = new Date();
    const result = await GuildModel.updateOne(
      {
        _id: guildId,
        priceAlerts: {
          $elemMatch: {
            gameKey: alert.gameKey,
            currency: alert.currency,
            threshold: alert.threshold,
            triggeredAt: null
          }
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

  async function evaluateAlert(
    guildId: string,
    alert: PriceAlertRule,
    dealsByCurrency: ReadonlyMap<string, DealInfo[]>,
    incompleteCurrencies: ReadonlySet<string>,
    missingStores: ReadonlyMap<string, ReadonlySet<string>>
  ): Promise<TriggeredPriceAlert | null> {
    const currency = String(alert.currency || "").toUpperCase();
    const deals = dealsByCurrency.get(currency);
    if (!deals || deals.length === 0) return null;
    const selected = cheapestMatchingDeal(deals, alert);
    const pricesIncomplete = incompleteCurrencies.has(currency) || triggeringStoreUnknown(deals, alert, missingStores.get(currency));
    if (!selected) {
      const priceUnknown = pricesIncomplete || deals.some(deal => dealMatchesPriceAlert(deal, alert));
      if (alert.triggeredAt && !priceUnknown) {
        await registerAbsentObservation(guildId, alert, (Number(alert.absentCycles) || 0) + 1);
      }
      return null;
    }
    if (selected.price > alert.threshold) {
      if (alert.triggeredAt && pricesIncomplete) return null;
      await updateObservedPrice(guildId, alert, selected.price, Boolean(alert.triggeredAt));
      return null;
    }
    if (alert.triggeredAt) {
      await updateObservedPrice(guildId, alert, selected.price, false);
      return null;
    }
    const triggeredAt = await claimTrigger(guildId, alert, selected.price, selected.deal.store);
    if (!triggeredAt) return null;
    return {
      alert,
      deal: selected.deal,
      price: selected.price,
      triggeredAt,
      embed: buildPriceAlertEmbed(alert, selected.deal, selected.price, formatPrice)
    };
  }

  async function processGuildPriceAlerts(
    client: NotificationDiscordClient,
    guild: GuildSettings,
    dealsByCurrency: ReadonlyMap<string, DealInfo[]>,
    incompleteCurrencies: ReadonlySet<string> = new Set(),
    missingStores: ReadonlyMap<string, ReadonlySet<string>> = new Map()
  ): Promise<void> {
    const alerts = Array.isArray(guild.priceAlerts) ? guild.priceAlerts : [];
    if (!alerts.length) return;
    const guildId = String(guild._id);
    const triggered: TriggeredPriceAlert[] = [];
    for (const alert of alerts) {
      try {
        const item = await evaluateAlert(guildId, alert, dealsByCurrency, incompleteCurrencies, missingStores);
        if (item) triggered.push(item);
      } catch (error: unknown) {
        logger("WARN", "PRICE_ALERT", `Alerta de pret pentru ${alert.gameKey} nu a putut fi evaluata in guild ${guildId}; celelalte alerte continua`, errorMessage(error));
      }
    }
    if (!triggered.length) return;
    const resolved = await resolveOutboundChannel({
      client,
      guild,
      channelId: guild.discountChannelId,
      context: "CRON_DISCOUNTS",
      disableFn: disableDiscountsForChannelError
    });
    if (resolved.abort) {
      for (const item of triggered) await rollbackOrReport(() => rollbackTriggeredAlert(guildId, item.alert), logger, { guildId, kind: "price-alert", itemId: `${item.alert.gameKey}:${item.alert.currency}` }, reportRollbackFailure);
      return;
    }
    const chunks = splitIntoChunks(triggered, 10);
    for (let index = 0; index < chunks.length; index++) {
      const chunk = chunks[index];
      const payload: Record<string, unknown> = { embeds: chunk.map(item => item.embed) };
      if (index === 0 && guild.discountRoleId) {
        payload.content = `<@&${guild.discountRoleId}>`;
        payload.allowedMentions = { roles: [guild.discountRoleId] };
      }
      try {
        await resolved.channel.send(payload);
        await sleepIfPositive(DISCORD_SEND_DELAY_MS);
      } catch (err: unknown) {
        const failed = chunks.slice(index).flat();
        for (const item of failed) await rollbackOrReport(() => rollbackTriggeredAlert(guildId, item.alert), logger, { guildId, kind: "price-alert", itemId: `${item.alert.gameKey}:${item.alert.currency}` }, reportRollbackFailure);
        logger("WARN", "PRICE_ALERT", `Trimiterea alertelor de pret a esuat pentru guild ${guildId}`, err);
        break;
      }
    }
  }

  return { processGuildPriceAlerts };
}

export { numericPrice, dealMatchesPriceAlert, cheapestMatchingDeal };
