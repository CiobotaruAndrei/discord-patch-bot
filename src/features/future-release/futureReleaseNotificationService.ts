"use strict";

import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { GuildExistsModel, GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import { isOneOf } from "../../shared/unknownValues.js";
import { FUTURE_RELEASE_THRESHOLD_DAYS } from "./futureReleaseNotifications.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { SteamSearchItem } from "../../sources/sourceTypes.js";
import type { FutureReleaseGameEntry } from "../guild-config/gameListSettingsTypes.js";
import type { SteamAppDetailsSummary } from "../../sources/sourceApis.js";

import type { NotificationDiscordClient, ResolveOutboundChannelResult } from "../notification-delivery/outboundChannel.js";
import {
  computeFutureReleaseUpdate,
  initialFutureReleaseState,
  parseReleaseTimestamp,
  type FutureReleaseGameState,
  type FutureReleaseNotification,
  type FutureReleaseObservation,
  type FutureReleaseThresholdDay
} from "./futureReleaseNotifications.js";
import {
  canDeliverFutureRelease,
  finishFutureReleaseInitialization,
  persistFutureReleaseState
} from "./futureReleaseGamesRepository.js";

import { FUTURE_RELEASE_CHANNEL_LOSS } from "./futureReleaseChannelLoss.js";
import { stopModuleAfterChannelLoss, type ChannelLossAlert } from "../notification-delivery/channelLoss.js";
import { inLanguage, tr } from "../../shared/language/botLanguage.js";

type ResolveOutboundChannel = (opts: {
  client: NotificationDiscordClient;
  guild: FutureReleaseGuildDoc;
  channelId: string | null | undefined;
  context: string;
  disableFn: (guildId: string, channelId: string, message: string) => Promise<WriteCounts>;
}) => Promise<ResolveOutboundChannelResult>;

export interface FutureReleaseGuildDoc {
  _id: string | number;
  futureReleaseChannelId?: string | null;
  futureReleaseActivationId?: string | null;
  futureReleaseInitializing?: boolean;
  futureReleaseGames?: FutureReleaseGameEntry[];
  currency?: string;
  language?: string;
}

type FutureReleaseGuildModel = GuildExistsModel & GuildWriteModel;

interface ObservationResult {
  observation: FutureReleaseObservation;
  sourceAppId?: string;
}

export interface FutureReleaseNotificationServiceDeps {
  GuildModel: FutureReleaseGuildModel;
  listSubscribedGuilds(): Promise<FutureReleaseGuildDoc[]>;
  logger: LoggerFunction;
  resolveOutboundChannel: ResolveOutboundChannel;
  searchSteamGameByName(query: string, currency: string): Promise<SteamSearchItem[]>;
  chooseBestSteamMatch(items: SteamSearchItem[], query: string, options?: { forceGameOnly?: boolean }): SteamSearchItem | null;
  fetchSteamPriceDetails(appId: string | number, currency: string): Promise<SteamAppDetailsSummary | null>;
  DEFAULT_CURRENCY: string;
  withMongoRetry<T>(fn: () => Promise<T>, options?: { label?: string }): Promise<T>;
  adminAlert?: ChannelLossAlert;
  now?: () => Date;
}

function validThresholds(value: number[] | undefined): FutureReleaseThresholdDay[] {
  if (!Array.isArray(value)) return [];
  return value.filter(entry => isOneOf(FUTURE_RELEASE_THRESHOLD_DAYS, entry));
}

function stateFromEntry(entry: FutureReleaseGameEntry): FutureReleaseGameState {
  if (entry.baselineDone !== true) return initialFutureReleaseState();
  return {
    baselineDone: true,
    notifiedThresholdDays: validThresholds(entry.notifiedThresholdDays),
    preorderSeen: entry.preorderSeen === true,
    observedPreorderPrice: typeof entry.observedPreorderPrice === "string" ? entry.observedPreorderPrice : null
  };
}

function displaySteamPrice(details: SteamAppDetailsSummary, currency: string): string | null {
  const price = details.price_overview;
  if (!price) return null;
  const formatted = price.final_formatted?.trim();
  if (formatted) return formatted;
  if (!Number.isFinite(price.final)) return null;
  return `${(price.final / 100).toFixed(2)} ${currency}`;
}

function trackedReleaseDate(official: string | undefined, entry: FutureReleaseGameEntry): string | null {
  const announced = official?.trim() ?? "";
  const manual = entry.manualReleaseDate?.trim() ?? "";
  if (parseReleaseTimestamp(announced) === null && parseReleaseTimestamp(manual) !== null) return manual;
  return announced || manual || entry.releaseDate || null;
}

function manualObservation(entry: FutureReleaseGameEntry): FutureReleaseObservation {
  return {
    gameName: entry.gameName,
    releaseDate: entry.releaseDate || null,
    preorderPrice: entry.preorderPrice || null
  };
}

function launchCountdown(days: number): string {
  if (days <= 0) return tr`se lanseaza astazi`;
  return days === 1 ? tr`lansare in o zi` : tr`lansare in ${days} ${days < 20 ? tr`zile` : tr`de zile`}`;
}

function notificationKey(notification: FutureReleaseNotification): string {
  switch (notification.kind) {
    case "threshold": return `prag ${notification.days} ${notification.releaseDate}`;
    case "preorder-available": return `precomanda ${notification.price}`;
    case "price-changed": return `pret ${notification.to}`;
    case "preorder-removed": return "precomanda retrasa";
  }
}

function notificationEmbed(notification: FutureReleaseNotification): Record<string, unknown> {
  if (notification.kind === "threshold") {
    return {
      title: `${notification.gameName}: ${launchCountdown(notification.remainingDays)}`,
      description: tr`Data de lansare urmarita: ${notification.releaseDate}`,
      color: 0x5865f2
    };
  }
  if (notification.kind === "preorder-available") {
    return {
      title: tr`${notification.gameName}: precomanda disponibila`,
      description: tr`Pret observat: ${notification.price}`,
      color: 0x57f287
    };
  }
  if (notification.kind === "price-changed") {
    return {
      title: tr`${notification.gameName}: pretul precomenzii s-a schimbat`,
      description: `${notification.from} -> ${notification.to}`,
      color: 0xfee75c
    };
  }
  return {
    title: tr`${notification.gameName}: precomanda nu mai este disponibila`,
    color: 0xed4245
  };
}
export function createFutureReleaseNotificationService(deps: FutureReleaseNotificationServiceDeps) {
  const { GuildModel, logger, resolveOutboundChannel } = deps;
  const clock = deps.now ?? dateNow;

  async function fetchObservation(entry: FutureReleaseGameEntry, currency: string, at: Date): Promise<ObservationResult | null> {
    let appId = entry.sourceAppId?.trim() || "";
    if (!appId) {
      const matches = await deps.searchSteamGameByName(entry.gameName, currency);
      const best = deps.chooseBestSteamMatch(matches, entry.gameName, { forceGameOnly: true });
      appId = best?.id == null ? "" : String(best.id);
      if (!appId) return { observation: manualObservation(entry) };
    }
    const details = await deps.fetchSteamPriceDetails(appId, currency);
    if (!details) return null;
    const releaseDate = trackedReleaseDate(details.release_date?.date, entry);
    const releaseTs = parseReleaseTimestamp(releaseDate);
    const isFuture = details.release_date?.coming_soon === true || (releaseTs !== null && releaseTs >= at.getTime());
    return {
      sourceAppId: appId,
      observation: {
        gameName: details.name?.trim() || entry.gameName,
        releaseDate,
        preorderPrice: isFuture ? displaySteamPrice(details, currency) : null,
        released: !isFuture && details.release_date?.coming_soon === false
      }
    };
  }

  async function processGuild(client: NotificationDiscordClient, guild: FutureReleaseGuildDoc, shouldAbort?: (() => boolean) | null): Promise<void> {
    const guildId = String(guild._id);
    const activationId = guild.futureReleaseActivationId?.trim();
    const channelId = guild.futureReleaseChannelId;
    if (!activationId || !channelId) return;
    const resolved = await resolveOutboundChannel({
      client,
      guild,
      channelId,
      context: "CRON_FUTURE_RELEASE",
      disableFn: (id, failedChannelId, message) =>
        stopModuleAfterChannelLoss({ GuildModel, adminAlert: deps.adminAlert }, FUTURE_RELEASE_CHANNEL_LOSS, id, failedChannelId, message)
    });
    if (resolved.abort) return;
    const currency = guild.currency?.trim() || deps.DEFAULT_CURRENCY;
    const entries = Array.isArray(guild.futureReleaseGames) ? guild.futureReleaseGames.slice(0, 20) : [];
    let initializationComplete = true;

    for (const entry of entries) {
      if (shouldAbort?.()) return;
      const at = clock();
      let observed: ObservationResult | null;
      try {
        observed = await fetchObservation(entry, currency, at);
      } catch (error) {
        initializationComplete = initializationComplete && entry.baselineDone === true;
        logger("WARN", "CRON_FUTURE_RELEASE", `Sursa future-release a esuat pentru ${entry.gameName}`, error);
        continue;
      }
      if (!observed) {
        initializationComplete = initializationComplete && entry.baselineDone === true;
        logger("WARN", "CRON_FUTURE_RELEASE", `Sursa future-release nu a returnat date pentru ${entry.gameName}`);
        continue;
      }
      const previousState = stateFromEntry(entry);
      const computed = computeFutureReleaseUpdate(observed.observation, previousState, at.getTime());
      let abortedEntry = false;
      let sendFailed = false;
      const deliveredThresholds = new Set<FutureReleaseThresholdDay>(previousState.notifiedThresholdDays);
      let deliveredPreorder = previousState.preorderSeen;
      let deliveredPreorderPrice = previousState.observedPreorderPrice;
      let deliveredCount = 0;

      for (const notification of computed.notifications) {
        if (!(await canDeliverFutureRelease(GuildModel, { guildId, activationId, channelId, gameName: entry.gameName }))) {
          logger("INFO", "CRON_FUTURE_RELEASE", `Abonarea s-a schimbat in timpul ciclului pentru guild ${guildId}; nu mai livrez ${entry.gameName}`);
          abortedEntry = true;
          break;
        }
        try {
          await resolved.channel.send({ embeds: [notificationEmbed(notification)] }, {
            itemKey: [activationId, entry.gameName, entry.stateRevision ?? 0, notificationKey(notification)].join(":")
          });
          deliveredCount += 1;
          if (notification.kind === "threshold") {
            for (const day of computed.nextState.notifiedThresholdDays) deliveredThresholds.add(day);
          } else if (notification.kind === "preorder-available") {
            deliveredPreorder = true;
            deliveredPreorderPrice = notification.price;
          } else if (notification.kind === "price-changed") {
            deliveredPreorder = true;
            deliveredPreorderPrice = notification.to;
          } else if (notification.kind === "preorder-removed") {
            deliveredPreorder = false;
            deliveredPreorderPrice = null;
          }
        } catch (error) {
          sendFailed = true;
          initializationComplete = initializationComplete && entry.baselineDone === true;
          logger("WARN", "CRON_FUTURE_RELEASE", `Livrarea future-release a esuat pentru ${entry.gameName} in guild ${guildId}`, error);
          break;
        }
      }
      if (abortedEntry) continue;
      if (sendFailed && deliveredCount === 0) continue;

      const stateToPersist: FutureReleaseGameState = sendFailed
        ? {
            baselineDone: previousState.baselineDone,
            notifiedThresholdDays: [...deliveredThresholds],
            preorderSeen: deliveredPreorder,
            observedPreorderPrice: deliveredPreorderPrice
          }
        : computed.nextState;

      try {
        const persisted = await deps.withMongoRetry(() => persistFutureReleaseState(
          GuildModel,
          guildId,
          activationId,
          entry.gameName,
          {
            ...stateToPersist,
            sourceAppId: observed.sourceAppId,
            releaseDate: observed.observation.releaseDate,
            preorderPrice: observed.observation.preorderPrice
          },
          at
        ), { label: "futureRelease:persist" });
        if (!persisted) continue;
      } catch (error) {
        initializationComplete = initializationComplete && entry.baselineDone === true;
        logger("WARN", "CRON_FUTURE_RELEASE", `Persistenta future-release a esuat pentru ${entry.gameName} in guild ${guildId}`, error);
        continue;
      }
    }

    if (guild.futureReleaseInitializing && initializationComplete) {
      await finishFutureReleaseInitialization(GuildModel, guildId, activationId);
    }
  }

  async function checkForFutureReleases(client: NotificationDiscordClient, shouldAbort: (() => boolean) | null = null): Promise<void> {
    if (shouldAbort?.()) return;
    const guilds = await deps.listSubscribedGuilds();
    for (const guild of guilds) {
      if (shouldAbort?.()) return;
      try {
        await inLanguage(guild.language, () => processGuild(client, guild, shouldAbort));
      } catch (error) {
        logger("WARN", "CRON_FUTURE_RELEASE", `Procesarea future-release a esuat pentru guild ${guild._id}`, error);
      }
    }
  }

  return { checkForFutureReleases, fetchObservation };
}
