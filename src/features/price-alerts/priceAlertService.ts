"use strict";
import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { GuildExistsModel, GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import { parseNonNegativePrice } from "../../shared/priceParsing.js";

import { isForeignCurrencyDeal } from "../../domain/deals/comparablePrice.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { PriceValue } from "../../shared/currencyTypes.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { PriceAlertRule } from "../guild-config/notificationSettingsTypes.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import type { NotificationDiscordClient, ResolveOutboundChannelResult } from "../notification-delivery/outboundChannel.js";
import { isAlertWaiting, markAlertTriggered, saveAbsentCycles, saveObservedPrice } from "./priceAlertRepository.js";
import { announcedPriceAlert } from "../notification-delivery/announcements.js";
import { cheapestMatchingDeal, dealMatchesPriceAlert } from "../../domain/deals/priceAlertMatching.js";
import { errorMessage } from "../../shared/errors.js";
import { tr } from "../../shared/language/botLanguage.js";
import { numberFrom } from "../../shared/plainValues.js";

type ResolveOutboundChannel = (options: {
  client: NotificationDiscordClient;
  guild: GuildSettings;
  channelId: string | null | undefined;
  context: string;
  disableFn: (guildId: string, channelId: string, message: string) => Promise<WriteCounts>;
}) => Promise<ResolveOutboundChannelResult>;

export interface PriceAlertServiceDeps {
  GuildModel: GuildWriteModel & GuildExistsModel;
  logger: LoggerFunction;
  resolveOutboundChannel: ResolveOutboundChannel;
  disableDiscountsForChannelError: (guildId: string, channelId: string, message: string) => Promise<WriteCounts>;
  formatPrice: (value: PriceValue, currencyCode?: string | null) => string;
  rearmAbsentCycles: number;
}

interface TriggeredPriceAlert {
  alert: PriceAlertRule;
  deal: DealInfo;
  price: number;
  embed: Record<string, unknown>;
}

const numericPrice = parseNonNegativePrice;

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
    timestamp: dateNow().toISOString()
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
    formatPrice, rearmAbsentCycles
  } = deps;

  const rearmThreshold = Math.max(1, Math.floor(rearmAbsentCycles) || 1);

  async function registerAbsentObservation(guildId: string, alert: PriceAlertRule, nextAbsent: number): Promise<void> {
    const rearm = nextAbsent >= rearmThreshold;
    await saveAbsentCycles(GuildModel, guildId, alert, rearm ? 0 : nextAbsent, rearm);
    if (rearm) {
      logger("INFO", "PRICE_ALERT", `Alerta de pret rearmata (jocul ${alert.gameKey} a lipsit ${nextAbsent} cicluri din feed-ul de reduceri) pentru guild ${guildId}`);
    }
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
        await registerAbsentObservation(guildId, alert, (numberFrom(alert.absentCycles) || 0) + 1);
      }
      return null;
    }
    if (selected.price > alert.threshold) {
      if (alert.triggeredAt && pricesIncomplete) return null;
      await saveObservedPrice(GuildModel, guildId, alert, selected.price, Boolean(alert.triggeredAt));
      return null;
    }
    if (alert.triggeredAt) {
      await saveObservedPrice(GuildModel, guildId, alert, selected.price, false);
      return null;
    }
    if (!await isAlertWaiting(GuildModel, guildId, alert)) return null;
    return {
      alert,
      deal: selected.deal,
      price: selected.price,
      embed: buildPriceAlertEmbed(alert, selected.deal, selected.price, formatPrice)
    };
  }

  function markTriggered(guildId: string, { alert, deal, price }: TriggeredPriceAlert): Promise<void> {
    return markAlertTriggered(GuildModel, guildId, alert, price, deal.store);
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
    if (resolved.abort) return;
    const queued = await resolved.channel.alreadyQueued(triggered.map(item => announcedPriceAlert(item.alert)));
    const isQueued = (item: TriggeredPriceAlert): boolean => queued.has(announcedPriceAlert(item.alert));
    for (const item of triggered.filter(isQueued)) await markTriggered(guildId, item);
    const chunks = splitIntoChunks(triggered.filter(item => !isQueued(item)), 10);
    for (const [index, chunk] of chunks.entries()) {
      const payload: Record<string, unknown> = { embeds: chunk.map(item => item.embed) };
      if (index === 0 && guild.discountRoleId) {
        payload.content = `<@&${guild.discountRoleId}>`;
        payload.allowedMentions = { roles: [guild.discountRoleId] };
      }
      try {
        await resolved.channel.send(payload, { announces: chunk.map(item => announcedPriceAlert(item.alert)) });
        for (const item of chunk) await markTriggered(guildId, item);
      } catch (err: unknown) {
        logger("WARN", "PRICE_ALERT", `Trimiterea alertelor de pret a esuat pentru guild ${guildId}`, err);
        break;
      }
    }
  }

  return { processGuildPriceAlerts };
}

export { numericPrice };
