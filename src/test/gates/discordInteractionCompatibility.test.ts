import test from "node:test";
import assert from "node:assert/strict";

import { imports, loadModulesIn } from "./sourceStructureQueries.js";
import type { AutocompleteInteraction, ButtonInteraction, ChatInputCommandInteraction, Interaction } from "discord.js";
import attachAdProtectionInteractionHandler from "../../features/ad-protection/commands/adProtectionInteractionHandler.js";
import attachAdminCommandAccessHandler from "../../features/admin-access/commands/adminCommandAccessHandler.js";
import attachAntiRaidInteractionHandler from "../../features/anti-raid/commands/antiRaidInteractionHandler.js";
import attachAuditLogInteractionHandler from "../../features/admin-records/commands/auditLogInteractionHandler.js";
import attachAutocompleteInteractionHandler from "../../features/autocomplete/commands/autocompleteInteractionHandler.js";
import attachBackupInteractionHandler from "../../features/config-backup/commands/backupInteractionHandler.js";
import attachConfigInteractionHandler from "../../features/guild-config/commands/configInteractionHandler.js";
import attachCoverageAliasHandler from "../../features/guild-config/commands/watchlistCoverageAndAliasHandler.js";
import attachDealScoreInteractionHandler from "../../features/game-info/commands/dealScoreInteractionHandler.js";
import attachDlcInteractionHandler from "../../features/dlc/commands/dlcInteractionHandler.js";
import attachFallbackInteractionHandler from "../../features/command-routing/fallbackInteractionHandler.js";
import attachFutureReleaseInteractionHandler from "../../features/future-release/commands/futureReleaseInteractionHandler.js";
import attachGameFilterHandlers from "../../features/guild-config/commands/gameFilterHandlers.js";
import attachGameInfoInteractionHandler from "../../features/game-info/commands/gameInfoInteractionHandler.js";
import attachGameOverviewInteractionHandler from "../../features/game-info/commands/gameOverviewInteractionHandler.js";
import attachGuildConfigurationAdminHandler from "../../features/config-reset/commands/guildConfigurationAdminHandler.js";
import attachHealthInteractionHandler from "../../features/bot-status/commands/healthInteractionHandler.js";
import attachHelpInteractionHandler from "../../features/command-help/commands/helpInteractionHandler.js";
import attachLatestInteractionHandler from "../../features/latest/commands/latestInteractionHandler.js";
import attachMaintenanceInteractionHandler from "../../features/bot-status/commands/maintenanceInteractionHandler.js";
import attachModerationAppealHandler from "../../features/moderation/commands/moderationAppealHandler.js";
import attachPersonalPriceAlertHandler from "../../features/personal-alerts/commands/personalPriceAlertHandler.js";
import attachModerationInteractionHandler from "../../features/moderation/commands/moderationInteractionHandler.js";
import attachPermissionRequestInteractionHandler from "../../features/moderation-guard/commands/permissionRequestInteractionHandler.js";
import attachPlayerCountAnalyticsHandler from "../../features/player-count/commands/playerCountAnalyticsHandler.js";
import attachPriceAlertInteractionHandler from "../../features/price-alerts/commands/priceAlertInteractionHandler.js";
import attachPriceCheckInteractionHandler from "../../features/game-info/commands/priceCheckInteractionHandler.js";
import attachProtectedResourceInteractionHandler from "../../features/protected-resources/commands/protectedResourceInteractionHandler.js";
import attachReportInteractionHandler from "../../features/feedback/commands/reportInteractionHandler.js";
import attachRolePingHandlers from "../../features/subscriptions/commands/rolePingHandlers.js";
import attachSecurityInteractionHandler from "../../features/protection-settings/commands/securityInteractionHandler.js";
import attachSecurityOverviewHandler from "../../features/security-overview/commands/securityOverviewHandler.js";
import attachSetInteractionHandler from "../../features/guild-config/commands/setInteractionHandler.js";
import attachSetupInteractionHandler from "../../features/guild-config/commands/setupInteractionHandler.js";
import attachSimpleCommandsHandler from "../../features/bot-status/commands/simpleCommandsHandler.js";
import attachSnoozeInteractionHandler from "../../features/command-snooze/commands/snoozeInteractionHandler.js";
import attachSourcesStatusHandler from "../../features/bot-status/commands/sourcesStatusHandler.js";
import attachStatusInteractionHandler from "../../features/bot-status/commands/statusInteractionHandler.js";
import attachSubscriptionNotificationHandlers from "../../features/subscriptions/commands/subscriptionNotificationHandlers.js";
import attachSuggestCommandInteractionHandler from "../../features/admin-records/commands/suggestCommandInteractionHandler.js";
import attachTemplatePreviewHandler from "../../features/notification-templates/commands/templateAndNotificationPreviewHandler.js";
import attachWatchlistGameSuggestionHandler from "../../features/admin-records/commands/watchlistGameSuggestionHandler.js";
import attachYouTubeInteractionHandler from "../../features/youtube/commands/youtubeInteractionHandler.js";

type HandledBy<Module extends { buildCommandHandler: (...args: never[]) => { handle: (interaction: never, games: never) => unknown } }> =
  Parameters<ReturnType<Module["buildCommandHandler"]>["handle"]>[0];

const ACCEPTS_REAL_DISCORD_INTERACTIONS = {
  attachAdProtectionInteractionHandler: (interaction: ChatInputCommandInteraction | ButtonInteraction): HandledBy<typeof attachAdProtectionInteractionHandler> => interaction,
  attachAdminCommandAccessHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachAdminCommandAccessHandler> => interaction,
  attachAntiRaidInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachAntiRaidInteractionHandler> => interaction,
  attachAuditLogInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachAuditLogInteractionHandler> => interaction,
  attachAutocompleteInteractionHandler: (interaction: AutocompleteInteraction): HandledBy<typeof attachAutocompleteInteractionHandler> => interaction,
  attachBackupInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachBackupInteractionHandler> => interaction,
  attachConfigInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachConfigInteractionHandler> => interaction,
  attachCoverageAliasHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachCoverageAliasHandler> => interaction,
  attachDealScoreInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachDealScoreInteractionHandler> => interaction,
  attachDlcInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachDlcInteractionHandler> => interaction,
  attachFallbackInteractionHandler: (interaction: Interaction): HandledBy<typeof attachFallbackInteractionHandler> => interaction,
  attachFutureReleaseInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachFutureReleaseInteractionHandler> => interaction,
  attachGameFilterHandlers: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachGameFilterHandlers> => interaction,
  attachGameInfoInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachGameInfoInteractionHandler> => interaction,
  attachGameOverviewInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachGameOverviewInteractionHandler> => interaction,
  attachGuildConfigurationAdminHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachGuildConfigurationAdminHandler> => interaction,
  attachHealthInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachHealthInteractionHandler> => interaction,
  attachHelpInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachHelpInteractionHandler> => interaction,
  attachLatestInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachLatestInteractionHandler> => interaction,
  attachMaintenanceInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachMaintenanceInteractionHandler> => interaction,
  attachModerationAppealHandler: (interaction: ChatInputCommandInteraction | ButtonInteraction): HandledBy<typeof attachModerationAppealHandler> => interaction,
  attachModerationInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachModerationInteractionHandler> => interaction,
  attachPermissionRequestInteractionHandler: (interaction: ChatInputCommandInteraction | ButtonInteraction): HandledBy<typeof attachPermissionRequestInteractionHandler> => interaction,
  attachPersonalPriceAlertHandler: (interaction: ChatInputCommandInteraction | ButtonInteraction): HandledBy<typeof attachPersonalPriceAlertHandler> => interaction,
  attachPlayerCountAnalyticsHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachPlayerCountAnalyticsHandler> => interaction,
  attachPriceAlertInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachPriceAlertInteractionHandler> => interaction,
  attachPriceCheckInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachPriceCheckInteractionHandler> => interaction,
  attachProtectedResourceInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachProtectedResourceInteractionHandler> => interaction,
  attachReportInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachReportInteractionHandler> => interaction,
  attachRolePingHandlers: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachRolePingHandlers> => interaction,
  attachSecurityInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachSecurityInteractionHandler> => interaction,
  attachSecurityOverviewHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachSecurityOverviewHandler> => interaction,
  attachSetInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachSetInteractionHandler> => interaction,
  attachSetupInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachSetupInteractionHandler> => interaction,
  attachSimpleCommandsHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachSimpleCommandsHandler> => interaction,
  attachSnoozeInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachSnoozeInteractionHandler> => interaction,
  attachSourcesStatusHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachSourcesStatusHandler> => interaction,
  attachStatusInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachStatusInteractionHandler> => interaction,
  attachSubscriptionNotificationHandlers: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachSubscriptionNotificationHandlers> => interaction,
  attachSuggestCommandInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachSuggestCommandInteractionHandler> => interaction,
  attachTemplatePreviewHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachTemplatePreviewHandler> => interaction,
  attachWatchlistGameSuggestionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachWatchlistGameSuggestionHandler> => interaction,
  attachYouTubeInteractionHandler: (interaction: ChatInputCommandInteraction): HandledBy<typeof attachYouTubeInteractionHandler> => interaction
} as const;

function registeredHandlerModules(): string[] {
  const names = loadModulesIn(["features", "command-registry", "descriptors"], () => true)
    .flatMap(query => imports(query))
    .flatMap(found => found.defaultName?.startsWith("attach") ? [found.defaultName] : []);
  return [...new Set(names)].sort();
}

test("fiecare handler din registru primeste interactiunea reala din discord.js, nu doar fake-ul din teste", () => {
  assert.deepEqual(Object.keys(ACCEPTS_REAL_DISCORD_INTERACTIONS).sort(), registeredHandlerModules());
});
