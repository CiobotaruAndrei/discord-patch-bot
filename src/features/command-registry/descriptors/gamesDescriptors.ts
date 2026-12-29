import { CONFIGURATION_HANDLER_KEYS } from "../../guild-config/commands/configInteractionHandler.js";
import { COVERAGE_ALIAS_HANDLER_KEYS } from "../../guild-config/commands/watchlistCoverageAndAliasHandler.js";
import { DEAL_SCORE_HANDLER_KEYS } from "../../game-info/commands/dealScoreInteractionHandler.js";
import { GAME_FILTER_HANDLER_KEYS } from "../../guild-config/commands/gameFilterHandlers.js";
import { GAME_INFO_HANDLER_KEYS } from "../../game-info/commands/gameInfoInteractionHandler.js";
import { GAME_OVERVIEW_HANDLER_KEYS } from "../../game-info/commands/gameOverviewInteractionHandler.js";
import { PLAYER_COUNT_HANDLER_KEYS } from "../../player-count/commands/playerCountAnalyticsHandler.js";
import { PRICE_CHECK_HANDLER_KEYS } from "../../game-info/commands/priceCheckInteractionHandler.js";
import { ROLE_PING_HANDLER_KEYS } from "../../notifications/commands/rolePingHandlers.js";
import { SET_HANDLER_KEYS } from "../../guild-config/commands/setInteractionHandler.js";
import { SNOOZE_HANDLER_KEYS } from "../../command-snooze/commands/snoozeInteractionHandler.js";
import { WATCHLIST_SUGGESTION_HANDLER_KEYS } from "../../admin-records/commands/watchlistGameSuggestionHandler.js";
import { chatInputRoute } from "../../command-routing/commandHandler.js";
import type { DefineDescriptor, AnyCommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import attachConfigInteractionHandler from "../../guild-config/commands/configInteractionHandler.js";
import attachCoverageAliasHandler from "../../guild-config/commands/watchlistCoverageAndAliasHandler.js";
import attachDealScoreInteractionHandler from "../../game-info/commands/dealScoreInteractionHandler.js";
import attachGameFilterHandlers from "../../guild-config/commands/gameFilterHandlers.js";
import attachGameInfoInteractionHandler from "../../game-info/commands/gameInfoInteractionHandler.js";
import attachGameOverviewInteractionHandler from "../../game-info/commands/gameOverviewInteractionHandler.js";
import attachPlayerCountAnalyticsHandler from "../../player-count/commands/playerCountAnalyticsHandler.js";
import attachPriceCheckInteractionHandler from "../../game-info/commands/priceCheckInteractionHandler.js";
import attachRolePingHandlers from "../../notifications/commands/rolePingHandlers.js";
import attachSetInteractionHandler from "../../guild-config/commands/setInteractionHandler.js";
import attachSnoozeInteractionHandler from "../../command-snooze/commands/snoozeInteractionHandler.js";
import attachWatchlistGameSuggestionHandler from "../../admin-records/commands/watchlistGameSuggestionHandler.js";

export function gamesDescriptors(
  define: DefineDescriptor
): readonly AnyCommandHandlerDescriptor[] {
  return [
    define({ id: "player-count", needs: PLAYER_COUNT_HANDLER_KEYS, domain: "game-info", build: context => chatInputRoute(attachPlayerCountAnalyticsHandler.buildCommandHandler(context)) }),
    define({ id: "game-overview", needs: GAME_OVERVIEW_HANDLER_KEYS, domain: "game-info", build: context => chatInputRoute(attachGameOverviewInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "coverage-alias", needs: COVERAGE_ALIAS_HANDLER_KEYS, domain: "configuration", build: context => chatInputRoute(attachCoverageAliasHandler.buildCommandHandler(context)) }),
    define({ id: "configuration", needs: CONFIGURATION_HANDLER_KEYS, domain: "configuration", build: context => chatInputRoute(attachConfigInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "watchlist-suggestion", needs: WATCHLIST_SUGGESTION_HANDLER_KEYS, domain: "configuration", build: context => chatInputRoute(attachWatchlistGameSuggestionHandler.buildCommandHandler(context)) }),
    define({ id: "price-check", needs: PRICE_CHECK_HANDLER_KEYS, domain: "game-info", build: context => chatInputRoute(attachPriceCheckInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "deal-score", needs: DEAL_SCORE_HANDLER_KEYS, domain: "game-info", build: context => chatInputRoute(attachDealScoreInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "game-info", needs: GAME_INFO_HANDLER_KEYS, domain: "game-info", build: context => chatInputRoute(attachGameInfoInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "snooze", needs: SNOOZE_HANDLER_KEYS, domain: "configuration", build: context => chatInputRoute(attachSnoozeInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "set", needs: SET_HANDLER_KEYS, domain: "configuration", build: context => chatInputRoute(attachSetInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "role-ping", needs: ROLE_PING_HANDLER_KEYS, domain: "configuration", build: context => chatInputRoute(attachRolePingHandlers.buildCommandHandler(context)) }),
    define({ id: "game-filter", needs: GAME_FILTER_HANDLER_KEYS, domain: "configuration", build: context => chatInputRoute(attachGameFilterHandlers.buildCommandHandler(context)) }),
  ];
}
