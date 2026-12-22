import { CONFIGURATION_HANDLER_KEYS } from "../../command-handlers/configInteractionHandler.js";
import { COVERAGE_ALIAS_HANDLER_KEYS } from "../../command-handlers/watchlistCoverageAndAliasHandler.js";
import { DEAL_SCORE_HANDLER_KEYS } from "../../command-handlers/dealScoreInteractionHandler.js";
import { GAME_FILTER_HANDLER_KEYS } from "../../command-handlers/gameFilterHandlers.js";
import { GAME_INFO_HANDLER_KEYS } from "../../command-handlers/gameInfoInteractionHandler.js";
import { GAME_OVERVIEW_HANDLER_KEYS } from "../../command-handlers/gameOverviewInteractionHandler.js";
import { PLAYER_COUNT_HANDLER_KEYS } from "../../command-handlers/playerCountAnalyticsHandler.js";
import { PRICE_CHECK_HANDLER_KEYS } from "../../command-handlers/priceCheckInteractionHandler.js";
import { ROLE_PING_HANDLER_KEYS } from "../../command-handlers/rolePingHandlers.js";
import { SET_HANDLER_KEYS } from "../../command-handlers/setInteractionHandler.js";
import { SNOOZE_HANDLER_KEYS } from "../../command-handlers/snoozeInteractionHandler.js";
import { WATCHLIST_SUGGESTION_HANDLER_KEYS } from "../../command-handlers/watchlistGameSuggestionHandler.js";
import { chatInputRoute } from "../commandHandler.js";
import type { DefineDescriptor, AnyCommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import attachConfigInteractionHandler from "../../command-handlers/configInteractionHandler.js";
import attachCoverageAliasHandler from "../../command-handlers/watchlistCoverageAndAliasHandler.js";
import attachDealScoreInteractionHandler from "../../command-handlers/dealScoreInteractionHandler.js";
import attachGameFilterHandlers from "../../command-handlers/gameFilterHandlers.js";
import attachGameInfoInteractionHandler from "../../command-handlers/gameInfoInteractionHandler.js";
import attachGameOverviewInteractionHandler from "../../command-handlers/gameOverviewInteractionHandler.js";
import attachPlayerCountAnalyticsHandler from "../../command-handlers/playerCountAnalyticsHandler.js";
import attachPriceCheckInteractionHandler from "../../command-handlers/priceCheckInteractionHandler.js";
import attachRolePingHandlers from "../../command-handlers/rolePingHandlers.js";
import attachSetInteractionHandler from "../../command-handlers/setInteractionHandler.js";
import attachSnoozeInteractionHandler from "../../command-handlers/snoozeInteractionHandler.js";
import attachWatchlistGameSuggestionHandler from "../../command-handlers/watchlistGameSuggestionHandler.js";

export function gamesDescriptors(
  define: DefineDescriptor
): readonly AnyCommandHandlerDescriptor[] {
  return [
    define({ id: "player-count", needs: PLAYER_COUNT_HANDLER_KEYS, domain: "game-info", help: ["player-count", "top active-games"], build: context => chatInputRoute(attachPlayerCountAnalyticsHandler.buildCommandHandler(context)) }),
    define({ id: "game-overview", needs: GAME_OVERVIEW_HANDLER_KEYS, domain: "game-info", help: ["game overview"], build: context => chatInputRoute(attachGameOverviewInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "coverage-alias", needs: COVERAGE_ALIAS_HANDLER_KEYS, domain: "configuration", help: ["watchlist coverage", "watchlist alias"], build: context => chatInputRoute(attachCoverageAliasHandler.buildCommandHandler(context)) }),
    define({ id: "configuration", needs: CONFIGURATION_HANDLER_KEYS, domain: "configuration", help: ["config"], build: context => chatInputRoute(attachConfigInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "watchlist-suggestion", needs: WATCHLIST_SUGGESTION_HANDLER_KEYS, domain: "configuration", help: ["watchlist suggest-game"], build: context => chatInputRoute(attachWatchlistGameSuggestionHandler.buildCommandHandler(context)) }),
    define({ id: "price-check", needs: PRICE_CHECK_HANDLER_KEYS, domain: "game-info", help: ["price-check"], build: context => chatInputRoute(attachPriceCheckInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "deal-score", needs: DEAL_SCORE_HANDLER_KEYS, domain: "game-info", help: ["deal-score"], build: context => chatInputRoute(attachDealScoreInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "game-info", needs: GAME_INFO_HANDLER_KEYS, domain: "game-info", help: ["game-info", "top active-games"], build: context => chatInputRoute(attachGameInfoInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "snooze", needs: SNOOZE_HANDLER_KEYS, domain: "configuration", help: ["snooze", "unsnooze"], build: context => chatInputRoute(attachSnoozeInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "set", needs: SET_HANDLER_KEYS, domain: "configuration", help: ["set"], build: context => chatInputRoute(attachSetInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "role-ping", needs: ROLE_PING_HANDLER_KEYS, domain: "configuration", help: ["role-ping"], build: context => chatInputRoute(attachRolePingHandlers.buildCommandHandler(context)) }),
    define({ id: "game-filter", needs: GAME_FILTER_HANDLER_KEYS, domain: "configuration", help: ["set games", "watchlist"], build: context => chatInputRoute(attachGameFilterHandlers.buildCommandHandler(context)) }),
  ];
}
