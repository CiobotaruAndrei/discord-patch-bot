import type { WatchlistGameSuggestionEntry, FutureReleaseGameEntry } from "./gameListSettingsTypes.js";
import type { NotificationMode, PendingUpdate, StoredPendingDiscount, LastErrorInfo, PriceAlertRule } from "./notificationSettingsTypes.js";
import type { YouTubeChannelSubscription, YouTubeFilters, YouTubeChannelRoute } from "./youtubeSettingsTypes.js";
import type { AdminCommandAccessByCommand, AdminCommandAccessConfig } from "./adminAccessSettingsTypes.js";
import type { BotLanguage } from "../../shared/language/botLanguage.js";
import type { CurrencyCode } from "../../shared/currencyTypes.js";

export interface GuildSettingsIdentity {
  _id: string;
}

export interface GuildConfigurationSettings {
  subscribed?: boolean;
  notificationChannelId?: string | null;
  discountsSubscribed?: boolean;
  discountChannelId?: string | null;
  minDiscountPercent?: number;
  includeFreeGames?: boolean;
  includePaidDiscounts?: boolean;
  notificationMode?: NotificationMode;
  language?: BotLanguage;
  updateMessageTemplate?: string | null;
  discountMessageTemplate?: string | null;
  currency?: CurrencyCode | string;
  enabledGames?: string[];
  commandSnoozes?: Map<string, Date | string | number> | Record<string, Date | string | number>;
  enabledStores?: string[];
  maxAbsolutePrice?: number;
  notificationRoleId?: string | null;
  discountRoleId?: string | null;
  adminAlertChannelId?: string | null;
  priceAlerts?: PriceAlertRule[];
  youtubeChannels?: YouTubeChannelSubscription[];
  youtubeNotificationChannelId?: string | null;
  youtubeNotificationsEnabled?: boolean;
  youtubeHasActivated?: boolean;
  youtubeFilters?: YouTubeFilters | null;
  youtubeMessageTemplate?: string | null;
  youtubeChannelRoutes?: YouTubeChannelRoute[];
  youtubeTitleIncludeWords?: string[];
  watchlistGameSuggestions?: WatchlistGameSuggestionEntry[];
  futureReleaseGames?: FutureReleaseGameEntry[];
  playerCountSubscribed?: boolean;
  playerCountChannelId?: string | null;
  playerCountGames?: string[];
  playerCountInitializing?: boolean;
  playerCountActivationId?: string | null;
  gameAliases?: Map<string, string[]> | Record<string, string[]>;
  timezone?: string;
  futureReleaseSubscribed?: boolean;
  futureReleaseChannelId?: string | null;
  dlcSubscribed?: boolean;
  dlcChannelId?: string | null;
  digestEnabled?: boolean;
  digestChannelId?: string | null;
  digestHour?: number;
  dlcBaselineSeeded?: boolean;
  dlcBaselinedGames?: string[] | null;
  updatesBaselinedGames?: string[] | null;
  discountsBaselinedStores?: string[] | null;
  newAccountAlertChannelId?: string | null;
  newAccountAlertsEnabled?: boolean;
  threatAlertChannelId?: string | null;
  threatProtectionEnabled?: boolean;
  permissionRequestChannelId?: string | null;
  antiRaidAlertChannelId?: string | null;
  antiRaidThresholds?: unknown;
  antiRaidEnabled?: boolean;
  antiRaidDryRunEnabled?: boolean;
  antiRaidTrustedBotIds?: string[];
  adAlertChannelId?: string | null;
  adProtectionEnabled?: boolean;
  moderationGuardEnabled?: boolean;
  warningChannelId?: string | null;
  lockedChannelIds?: string[];
  lockedChannelPermissions?: Array<{
    channelId: string;
    sendMessages: "allow" | "deny" | "inherit";
  }>;
}

export interface GuildSecuritySettings {
  adminCommandAccess?: AdminCommandAccessConfig | null;
  adminCommandAccessByCommand?: AdminCommandAccessByCommand | null;
}

export interface GuildOperationalSettings {
  pendingUpdates?: Map<string, PendingUpdate[]> | Record<string, PendingUpdate[]>;
  pendingDiscounts?: StoredPendingDiscount[];
  lastProcessedGameKey?: string | null;
  updatesInitializing?: boolean;
  updatesActivationId?: string | null;
  updatesLastError?: LastErrorInfo | null;
  discountsInitializing?: boolean;
  discountsActivationId?: string | null;
  discountsLastError?: LastErrorInfo | null;
  futureReleaseInitializing?: boolean;
  futureReleaseActivationId?: string | null;
  futureReleaseLastError?: LastErrorInfo | null;
  playerCountLastError?: LastErrorInfo | null;
  dlcInitializing?: boolean;
  dlcActivationId?: string | null;
  dlcLastError?: LastErrorInfo | null;
  digestLastSentDay?: string | null;
  digestLastError?: LastErrorInfo | null;
  seenHashVersionUpdates?: number;
  seenHashVersionDiscounts?: number;
}

export type GuildSettings = GuildSettingsIdentity & GuildConfigurationSettings & GuildSecuritySettings & GuildOperationalSettings;

export interface GuildSettingsReader {
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
}
