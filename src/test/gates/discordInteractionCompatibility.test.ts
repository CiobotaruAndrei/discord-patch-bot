import test from "node:test";
import assert from "node:assert/strict";

import { imports, loadModulesIn } from "./sourceStructureQueries.js";
import type { AutocompleteInteraction, ButtonInteraction, ChatInputCommandInteraction, Interaction } from "discord.js";
import attachAdProtectionInteractionHandler from "../../features/command-handlers/adProtectionInteractionHandler.js";
import attachAdminCommandAccessHandler from "../../features/command-handlers/adminCommandAccessHandler.js";
import attachAntiRaidInteractionHandler from "../../features/command-handlers/antiRaidInteractionHandler.js";
import attachAuditLogInteractionHandler from "../../features/command-handlers/auditLogInteractionHandler.js";
import attachAutocompleteInteractionHandler from "../../features/command-handlers/autocompleteInteractionHandler.js";
import attachBackupInteractionHandler from "../../features/command-handlers/backupInteractionHandler.js";
import attachConfigInteractionHandler from "../../features/command-handlers/configInteractionHandler.js";
import attachCoverageAliasHandler from "../../features/command-handlers/watchlistCoverageAndAliasHandler.js";
import attachDealScoreInteractionHandler from "../../features/command-handlers/dealScoreInteractionHandler.js";
import attachDlcInteractionHandler from "../../features/command-handlers/dlcInteractionHandler.js";
import attachFallbackInteractionHandler from "../../features/command-handlers/fallbackInteractionHandler.js";
import attachFutureReleaseInteractionHandler from "../../features/command-handlers/futureReleaseInteractionHandler.js";
import attachGameFilterHandlers from "../../features/command-handlers/gameFilterHandlers.js";
import attachGameInfoInteractionHandler from "../../features/command-handlers/gameInfoInteractionHandler.js";
import attachGameOverviewInteractionHandler from "../../features/command-handlers/gameOverviewInteractionHandler.js";
import attachGuildConfigurationAdminHandler from "../../features/command-handlers/guildConfigurationAdminHandler.js";
import attachHealthInteractionHandler from "../../features/command-handlers/healthInteractionHandler.js";
import attachHelpInteractionHandler from "../../features/command-handlers/helpInteractionHandler.js";
import attachLatestInteractionHandler from "../../features/command-handlers/latestInteractionHandler.js";
import attachMaintenanceInteractionHandler from "../../features/command-handlers/maintenanceInteractionHandler.js";
import attachModerationAppealHandler from "../../features/command-handlers/moderationAppealHandler.js";
import attachPersonalPriceAlertHandler from "../../features/command-handlers/personalPriceAlertHandler.js";
import attachModerationInteractionHandler from "../../features/command-handlers/moderationInteractionHandler.js";
import attachPermissionRequestInteractionHandler from "../../features/command-handlers/permissionRequestInteractionHandler.js";
import attachPlayerCountAnalyticsHandler from "../../features/command-handlers/playerCountAnalyticsHandler.js";
import attachPriceAlertInteractionHandler from "../../features/command-handlers/priceAlertInteractionHandler.js";
import attachPriceCheckInteractionHandler from "../../features/command-handlers/priceCheckInteractionHandler.js";
import attachProtectedResourceInteractionHandler from "../../features/command-handlers/protectedResourceInteractionHandler.js";
import attachReportInteractionHandler from "../../features/command-handlers/reportInteractionHandler.js";
import attachRolePingHandlers from "../../features/command-handlers/rolePingHandlers.js";
import attachSecurityInteractionHandler from "../../features/command-handlers/securityInteractionHandler.js";
import attachSecurityOverviewHandler from "../../features/command-handlers/securityOverviewHandler.js";
import attachSetInteractionHandler from "../../features/command-handlers/setInteractionHandler.js";
import attachSetupInteractionHandler from "../../features/command-handlers/setupInteractionHandler.js";
import attachSimpleCommandsHandler from "../../features/command-handlers/simpleCommandsHandler.js";
import attachSnoozeInteractionHandler from "../../features/command-handlers/snoozeInteractionHandler.js";
import attachSourcesStatusHandler from "../../features/command-handlers/sourcesStatusHandler.js";
import attachStatusInteractionHandler from "../../features/command-handlers/statusInteractionHandler.js";
import attachSubscriptionNotificationHandlers from "../../features/command-handlers/subscriptionNotificationHandlers.js";
import attachSuggestCommandInteractionHandler from "../../features/command-handlers/suggestCommandInteractionHandler.js";
import attachTemplatePreviewHandler from "../../features/command-handlers/templateAndNotificationPreviewHandler.js";
import attachWatchlistGameSuggestionHandler from "../../features/command-handlers/watchlistGameSuggestionHandler.js";
import attachYouTubeInteractionHandler from "../../features/command-handlers/youtubeInteractionHandler.js";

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
