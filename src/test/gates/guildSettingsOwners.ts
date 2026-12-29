import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import type { MODERATION_FIELDS } from "../../shared/guildModerationFields.js";
import type { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";

type GuildSettingsField = Exclude<keyof GuildSettings, "_id"> | (typeof MODERATION_FIELDS)[number] | (typeof SECURITY_FIELDS)[number];

const ADMIN_ACCESS = "features/admin-access/adminAccessRepository.ts";
const ALIASES = "features/guild-config/gameAliasRepository.ts";
const DIGEST = "features/notifications/digestSettingsRepository.ts";
const FUTURE_RELEASE = "features/future-release/futureReleaseGamesRepository.ts";
const GUILD_CONFIG = "features/guild-config/guildConfigRepository.ts";
const LOCKED_CHANNELS = "features/channel-lock/lockedChannelsRepository.ts";
const OBSERVATIONS = "features/account-security/botObservationRepository.ts";
const PLAYER_COUNT = "features/player-count/playerCountSubscriptionRepository.ts";
const PRICE_ALERTS = "features/notifications/priceAlertRepository.ts";
const PROTECTION = "features/protection-settings/protectionSettingsRepository.ts";
const SANCTIONS = "features/moderation/sanctionRepository.ts";
const SUBSCRIPTIONS = "features/notifications/subscriptionStateRepository.ts";
const SUGGESTIONS = "features/admin-records/watchlistGameSuggestionsRepository.ts";
const TRUSTED_BOTS = "features/anti-raid/trustedRaidBots.ts";
const WARNINGS = "features/moderation/warningRepository.ts";
const YOUTUBE = "features/youtube/youtubeGuildConfigRepository.ts";

export const NO_COMMAND_WRITES_IT = "nicio comanda nu il schimba";

export const GUILD_SETTINGS_OWNERS: Readonly<Record<GuildSettingsField, string>> = {
  adminCommandAccess: ADMIN_ACCESS,
  adminCommandAccessByCommand: ADMIN_ACCESS,
  gameAliases: ALIASES,
  digestEnabled: DIGEST,
  digestChannelId: DIGEST,
  digestHour: DIGEST,
  digestLastSentDay: DIGEST,
  digestLastError: DIGEST,
  timezone: DIGEST,
  futureReleaseGames: FUTURE_RELEASE,
  futureReleaseSubscribed: FUTURE_RELEASE,
  futureReleaseChannelId: FUTURE_RELEASE,
  futureReleaseInitializing: FUTURE_RELEASE,
  futureReleaseActivationId: FUTURE_RELEASE,
  futureReleaseLastError: FUTURE_RELEASE,
  notificationMode: GUILD_CONFIG,
  language: GUILD_CONFIG,
  enabledGames: GUILD_CONFIG,
  commandSnoozes: GUILD_CONFIG,
  notificationRoleId: GUILD_CONFIG,
  discountRoleId: GUILD_CONFIG,
  adminAlertChannelId: GUILD_CONFIG,
  updateMessageTemplate: GUILD_CONFIG,
  discountMessageTemplate: GUILD_CONFIG,
  youtubeMessageTemplate: GUILD_CONFIG,
  lockedChannelIds: LOCKED_CHANNELS,
  lockedChannelPermissions: LOCKED_CHANNELS,
  botObservations: OBSERVATIONS,
  playerCountSubscribed: PLAYER_COUNT,
  playerCountChannelId: PLAYER_COUNT,
  playerCountGames: PLAYER_COUNT,
  playerCountInitializing: PLAYER_COUNT,
  playerCountActivationId: PLAYER_COUNT,
  playerCountLastError: PLAYER_COUNT,
  priceAlerts: PRICE_ALERTS,
  newAccountAlertChannelId: PROTECTION,
  newAccountAlertsEnabled: PROTECTION,
  threatAlertChannelId: PROTECTION,
  threatProtectionEnabled: PROTECTION,
  permissionRequestChannelId: PROTECTION,
  antiRaidAlertChannelId: PROTECTION,
  antiRaidThresholds: PROTECTION,
  antiRaidEnabled: PROTECTION,
  antiRaidDryRunEnabled: PROTECTION,
  adAlertChannelId: PROTECTION,
  adProtectionEnabled: PROTECTION,
  moderationGuardEnabled: PROTECTION,
  warningChannelId: PROTECTION,
  moderationTimeouts: SANCTIONS,
  moderationMutes: SANCTIONS,
  subscribed: SUBSCRIPTIONS,
  notificationChannelId: SUBSCRIPTIONS,
  pendingUpdates: SUBSCRIPTIONS,
  lastProcessedGameKey: SUBSCRIPTIONS,
  updatesInitializing: SUBSCRIPTIONS,
  updatesActivationId: SUBSCRIPTIONS,
  updatesLastError: SUBSCRIPTIONS,
  updatesBaselinedGames: SUBSCRIPTIONS,
  seenHashVersionUpdates: SUBSCRIPTIONS,
  discountsSubscribed: SUBSCRIPTIONS,
  discountChannelId: SUBSCRIPTIONS,
  pendingDiscounts: SUBSCRIPTIONS,
  discountsInitializing: SUBSCRIPTIONS,
  discountsActivationId: SUBSCRIPTIONS,
  discountsLastError: SUBSCRIPTIONS,
  discountsBaselinedStores: SUBSCRIPTIONS,
  seenHashVersionDiscounts: SUBSCRIPTIONS,
  minDiscountPercent: SUBSCRIPTIONS,
  maxAbsolutePrice: SUBSCRIPTIONS,
  includeFreeGames: SUBSCRIPTIONS,
  includePaidDiscounts: SUBSCRIPTIONS,
  currency: SUBSCRIPTIONS,
  enabledStores: SUBSCRIPTIONS,
  dlcSubscribed: SUBSCRIPTIONS,
  dlcChannelId: SUBSCRIPTIONS,
  dlcInitializing: SUBSCRIPTIONS,
  dlcActivationId: SUBSCRIPTIONS,
  dlcLastError: SUBSCRIPTIONS,
  dlcBaselineSeeded: SUBSCRIPTIONS,
  dlcBaselinedGames: SUBSCRIPTIONS,
  watchlistGameSuggestions: SUGGESTIONS,
  antiRaidTrustedBotIds: TRUSTED_BOTS,
  moderationWarnings: WARNINGS,
  moderationWarnBanLimit: WARNINGS,
  youtubeChannels: YOUTUBE,
  youtubeNotificationChannelId: YOUTUBE,
  youtubeNotificationsEnabled: YOUTUBE,
  youtubeHasActivated: YOUTUBE,
  youtubeFilters: YOUTUBE,
  youtubeChannelRoutes: YOUTUBE,
  youtubeTitleIncludeWords: YOUTUBE,
  outboxRecoveryVerify: NO_COMMAND_WRITES_IT,
  purgeAmount: NO_COMMAND_WRITES_IT
};

export const SAME_NAME_ELSEWHERE: Readonly<Record<string, readonly string[]>> = {
  [PRICE_ALERTS]: ["currency"],
  "features/personal-alerts/personalPriceAlertRepository.ts": ["currency", "language"]
};

export const WHOLE_DOCUMENT_WRITERS: Readonly<Record<string, string>> = {
  "features/config-backup/configBackupRepository.ts": "/config restore repune toate setarile dintr-o copie, intr-o singura scriere",
  "features/config-reset/guildConfigReset.ts": "resetarea configuratiei repune toate setarile la valorile de pornire, impreuna cu intrarea din audit"
};
