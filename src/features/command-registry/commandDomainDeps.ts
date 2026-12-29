
import attachFallbackInteractionHandler from "../command-routing/fallbackInteractionHandler.js";
import attachSimpleCommandsHandler from "../bot-status/commands/simpleCommandsHandler.js";
import attachSetupInteractionHandler from "../guild-config/commands/setupInteractionHandler.js";
import attachSubscriptionNotificationHandlers from "../subscriptions/commands/subscriptionNotificationHandlers.js";
import attachGameFilterHandlers from "../guild-config/commands/gameFilterHandlers.js";
import attachRolePingHandlers from "../subscriptions/commands/rolePingHandlers.js";
import attachSetInteractionHandler from "../guild-config/commands/setInteractionHandler.js";
import attachLatestInteractionHandler from "../latest/commands/latestInteractionHandler.js";
import attachStatusInteractionHandler from "../bot-status/commands/statusInteractionHandler.js";
import attachReportInteractionHandler from "../feedback/commands/reportInteractionHandler.js";
import attachHealthInteractionHandler from "../bot-status/commands/healthInteractionHandler.js";
import attachConfigInteractionHandler from "../guild-config/commands/configInteractionHandler.js";
import attachGuildConfigurationAdminHandler from "../config-reset/commands/guildConfigurationAdminHandler.js";
import attachAdminCommandAccessHandler from "../admin-access/commands/adminCommandAccessHandler.js";
import attachPersonalPriceAlertHandler from "../personal-alerts/commands/personalPriceAlertHandler.js";
import attachPriceAlertInteractionHandler from "../price-alerts/commands/priceAlertInteractionHandler.js";
import attachBackupInteractionHandler from "../config-backup/commands/backupInteractionHandler.js";
import attachAuditLogInteractionHandler from "../admin-records/commands/auditLogInteractionHandler.js";
import attachSuggestCommandInteractionHandler from "../admin-records/commands/suggestCommandInteractionHandler.js";
import attachWatchlistGameSuggestionHandler from "../admin-records/commands/watchlistGameSuggestionHandler.js";
import attachPriceCheckInteractionHandler from "../game-info/commands/priceCheckInteractionHandler.js";
import attachDealScoreInteractionHandler from "../game-info/commands/dealScoreInteractionHandler.js";
import attachGameInfoInteractionHandler from "../game-info/commands/gameInfoInteractionHandler.js";
import attachMaintenanceInteractionHandler from "../bot-status/commands/maintenanceInteractionHandler.js";
import attachFutureReleaseInteractionHandler from "../future-release/commands/futureReleaseInteractionHandler.js";
import attachYouTubeInteractionHandler from "../youtube/commands/youtubeInteractionHandler.js";
import attachSnoozeInteractionHandler from "../command-snooze/commands/snoozeInteractionHandler.js";
import attachSourcesStatusHandler from "../bot-status/commands/sourcesStatusHandler.js";
import attachDlcInteractionHandler from "../dlc/commands/dlcInteractionHandler.js";
import attachGameOverviewInteractionHandler from "../game-info/commands/gameOverviewInteractionHandler.js";
import attachPlayerCountAnalyticsHandler from "../player-count/commands/playerCountAnalyticsHandler.js";
import attachCoverageAliasHandler from "../guild-config/commands/watchlistCoverageAndAliasHandler.js";
import attachTemplatePreviewHandler from "../notification-templates/commands/templateAndNotificationPreviewHandler.js";
import attachAutocompleteInteractionHandler from "../autocomplete/commands/autocompleteInteractionHandler.js";
import attachHelpInteractionHandler from "../command-help/commands/helpInteractionHandler.js";
import attachModerationInteractionHandler from "../moderation/commands/moderationInteractionHandler.js";
import attachModerationAppealHandler from "../moderation/commands/moderationAppealHandler.js";
import attachSecurityInteractionHandler from "../protection-settings/commands/securityInteractionHandler.js";
import attachPermissionRequestInteractionHandler from "../moderation-guard/commands/permissionRequestInteractionHandler.js";
import attachProtectedResourceInteractionHandler from "../protected-resources/commands/protectedResourceInteractionHandler.js";
import attachAntiRaidInteractionHandler from "../anti-raid/commands/antiRaidInteractionHandler.js";
import attachAdProtectionInteractionHandler from "../ad-protection/commands/adProtectionInteractionHandler.js";
import attachSecurityOverviewHandler from "../security-overview/commands/securityOverviewHandler.js";

type HandlerDeps<T> = T extends { buildCommandHandler: (context: infer D) => unknown } ? D : never;

export type GameInfoCommandDeps =
  HandlerDeps<typeof attachPlayerCountAnalyticsHandler>
  & HandlerDeps<typeof attachGameOverviewInteractionHandler>
  & HandlerDeps<typeof attachPriceCheckInteractionHandler>
  & HandlerDeps<typeof attachDealScoreInteractionHandler>
  & HandlerDeps<typeof attachGameInfoInteractionHandler>;

export type AdminCommandDeps =
  HandlerDeps<typeof attachSourcesStatusHandler>
  & HandlerDeps<typeof attachGuildConfigurationAdminHandler>
  & HandlerDeps<typeof attachSecurityInteractionHandler>
  & HandlerDeps<typeof attachPermissionRequestInteractionHandler>
  & HandlerDeps<typeof attachProtectedResourceInteractionHandler>
  & HandlerDeps<typeof attachAntiRaidInteractionHandler>
  & HandlerDeps<typeof attachAdProtectionInteractionHandler>
  & HandlerDeps<typeof attachSecurityOverviewHandler>
  & HandlerDeps<typeof attachAdminCommandAccessHandler>
  & HandlerDeps<typeof attachModerationInteractionHandler>
  & HandlerDeps<typeof attachModerationAppealHandler>
  & HandlerDeps<typeof attachBackupInteractionHandler>
  & HandlerDeps<typeof attachAuditLogInteractionHandler>
  & HandlerDeps<typeof attachMaintenanceInteractionHandler>
  & HandlerDeps<typeof attachHealthInteractionHandler>;

export type NotificationCommandDeps =
  HandlerDeps<typeof attachTemplatePreviewHandler>
  & HandlerDeps<typeof attachDlcInteractionHandler>
  & HandlerDeps<typeof attachPriceAlertInteractionHandler>
  & HandlerDeps<typeof attachPersonalPriceAlertHandler>
  & HandlerDeps<typeof attachFutureReleaseInteractionHandler>
  & HandlerDeps<typeof attachSubscriptionNotificationHandlers>
  & HandlerDeps<typeof attachSetupInteractionHandler>;

type ConfigurationCommandDeps =
  HandlerDeps<typeof attachCoverageAliasHandler>
  & HandlerDeps<typeof attachConfigInteractionHandler>
  & HandlerDeps<typeof attachWatchlistGameSuggestionHandler>
  & HandlerDeps<typeof attachSnoozeInteractionHandler>
  & HandlerDeps<typeof attachSetInteractionHandler>
  & HandlerDeps<typeof attachRolePingHandlers>
  & HandlerDeps<typeof attachGameFilterHandlers>;

type CoreCommandDeps =
  HandlerDeps<typeof attachSuggestCommandInteractionHandler>
  & HandlerDeps<typeof attachReportInteractionHandler>
  & HandlerDeps<typeof attachStatusInteractionHandler>
  & HandlerDeps<typeof attachLatestInteractionHandler>
  & HandlerDeps<typeof attachSimpleCommandsHandler>
  & HandlerDeps<typeof attachHelpInteractionHandler>;

type YouTubeCommandDeps = HandlerDeps<typeof attachYouTubeInteractionHandler>;

type RoutingCommandDeps =
  HandlerDeps<typeof attachAutocompleteInteractionHandler>
  & HandlerDeps<typeof attachFallbackInteractionHandler>;

export type CommandDomainDeps = {
  "game-info": GameInfoCommandDeps;
  admin: AdminCommandDeps;
  notifications: NotificationCommandDeps;
  configuration: ConfigurationCommandDeps;
  core: CoreCommandDeps;
  youtube: YouTubeCommandDeps;
  routing: RoutingCommandDeps;
};
