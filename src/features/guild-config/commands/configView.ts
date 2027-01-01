"use strict";

import type { CurrencyCode } from "../../../shared/currencyTypes.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { GuildSettings } from "../guildSettingsTypes.js";
import type { NotificationMode } from "../notificationSettingsTypes.js";
import { DEFAULT_DIGEST_HOUR, deliversByDigest, digestTimeZone } from "../../daily-digest/dailyDigestSchedule.js";
import { clampJoinedList } from "../../command-presentation/discordListLimit.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { numberFrom } from "../../../shared/plainValues.js";

export interface ConfigEmbed {
  title: string;
  description: string;
  color: number;
  fields: Array<{ name: string; value: string; inline: boolean }>;
}

function onOff(value: boolean | undefined, fallback: boolean): string {
  return (value ?? fallback) ? "on" : "off";
}

function formatChannel(id: string | null | undefined, active: boolean | undefined): string {
  const target = id ? `<#${id}>` : tr`neconfigurat`;
  return active ? target : tr`${target} (oprit)`;
}

function formatDigest(settings: GuildSettings | null): string {
  if (!deliversByDigest(settings ?? {})) return tr`oprit`;
  return tr`${formatChannel(settings?.digestChannelId, true)}, ora ${settings?.digestHour ?? DEFAULT_DIGEST_HOUR}:00 (${digestTimeZone(settings)})`;
}

function formatRole(id: string | null | undefined): string {
  return id ? `<@&${id}>` : tr`neconfigurat`;
}

function formatAdminAlertChannel(id: string | null | undefined): string {
  return id ? `<#${id}>` : tr`oprit`;
}

function formatGames(settings: GuildSettings | null, games: readonly GameConfig[]): string {
  const enabled = Array.isArray(settings?.enabledGames) ? settings.enabledGames : [];
  if (!enabled.length) return tr`toate jocurile configurate`;
  const byKey = new Map(games.map(game => [String(game.key).toLowerCase(), game]));
  const items = enabled.map(key => {
    const game = byKey.get(String(key).toLowerCase());
    return game ? `${game.name} (${game.key})` : String(key);
  });
  return clampJoinedList(items, 1024, { separator: ", " });
}

function formatStores(settings: GuildSettings | null): string {
  const stores = Array.isArray(settings?.enabledStores) ? settings.enabledStores : [];
  return stores.length ? stores.join(", ") : tr`toate magazinele`;
}

export function buildConfigEmbed(settings: GuildSettings | null, games: readonly GameConfig[], defaultCurrency: CurrencyCode): ConfigEmbed {
  const mode: NotificationMode = settings?.notificationMode === "compact" ? "compact" : "detailed";
  const minDiscount = Number.isFinite(settings?.minDiscountPercent) ? numberFrom(settings?.minDiscountPercent) : 70;
  const maxPrice = Number.isFinite(settings?.maxAbsolutePrice) ? numberFrom(settings?.maxAbsolutePrice) : 0;
  const currency = String(settings?.currency || defaultCurrency);

  return {
    title: tr`Configuratie server`,
    description: tr`Setarile active pentru notificari, reduceri, roluri si canale.`,
    color: 0x3498db,
    fields: [
      {
        name: tr`Afisare si filtre`,
        value: [
          tr`limba: ${settings?.language === "en" ? "English" : "Română"}`,
          `mode: ${mode}`,
          `mindiscount: ${minDiscount}%`,
          `maxprice: ${maxPrice > 0 ? maxPrice : tr`fara limita`}`,
          `free: ${onOff(settings?.includeFreeGames, true)}`,
          `paid: ${onOff(settings?.includePaidDiscounts, true)}`,
          `currency: ${currency}`,
          `stores: ${formatStores(settings)}`
        ].join("\n"),
        inline: false
      },
      {
        name: tr`Jocuri`,
        value: formatGames(settings, games),
        inline: false
      },
      {
        name: tr`Roluri si canale`,
        value: [
          tr`rol update: ${formatRole(settings?.notificationRoleId)}`,
          tr`rol reduceri: ${formatRole(settings?.discountRoleId)}`,
          tr`canal update: ${formatChannel(settings?.notificationChannelId, settings?.subscribed)}`,
          tr`canal reduceri: ${formatChannel(settings?.discountChannelId, settings?.discountsSubscribed)}`,
          tr`canal YouTube: ${formatChannel(settings?.youtubeNotificationChannelId, settings?.youtubeNotificationsEnabled)}`,
          tr`canal future-release: ${formatChannel(settings?.futureReleaseChannelId, settings?.futureReleaseSubscribed)}`,
          tr`canal DLC automat: ${formatChannel(settings?.dlcChannelId, settings?.dlcSubscribed)}`,
          tr`canal player-count: ${formatChannel(settings?.playerCountChannelId, settings?.playerCountSubscribed)}`,
          tr`rezumat zilnic: ${formatDigest(settings)}`,
          tr`canal alerte admin: ${formatAdminAlertChannel(settings?.adminAlertChannelId)}`
        ].join("\n"),
        inline: false
      },
      {
        name: tr`Alerte de pret`,
        value: tr`${Array.isArray(settings?.priceAlerts) ? settings.priceAlerts.length : 0} configurate`,
        inline: false
      },
      {
        name: tr`Liste propuse`,
        value: [
          tr`${Array.isArray(settings?.watchlistGameSuggestions) ? settings.watchlistGameSuggestions.length : 0} jocuri propuse pentru watchlist`,
          tr`${Array.isArray(settings?.futureReleaseGames) ? settings.futureReleaseGames.length : 0} jocuri future-release`
        ].join("\n"),
        inline: false
      },
      {
        name: "YouTube",
        value: [
          tr`${Array.isArray(settings?.youtubeChannels) ? settings.youtubeChannels.length : 0} canale urmarite`,
          tr`${Array.isArray(settings?.youtubeChannelRoutes) ? settings.youtubeChannelRoutes.reduce((total, route) => total + route.discordChannelIds.length, 0) : 0} rute speciale`,
          tr`${Array.isArray(settings?.youtubeTitleIncludeWords) ? settings.youtubeTitleIncludeWords.length : 0} filtre de titlu`,
          tr`sablon mesaj: ${settings?.youtubeMessageTemplate ? tr`personalizat` : tr`implicit`}`
        ].join("\n"),
        inline: false
      }
    ]
  };
}
