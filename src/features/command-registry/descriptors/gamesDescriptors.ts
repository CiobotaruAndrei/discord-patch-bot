import { chatInputRoute } from "../../command-routing/commandHandler.js";
import type { CommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import { buildFromServices } from "../../../shared/serviceComposition.js";
import attachConfigInteractionHandler from "../../guild-config/commands/configInteractionHandler.js";
import attachCoverageAliasHandler from "../../guild-config/commands/watchlistCoverageAndAliasHandler.js";
import attachDealScoreInteractionHandler from "../../game-info/commands/dealScoreInteractionHandler.js";
import attachGameFilterHandlers from "../../guild-config/commands/gameFilterHandlers.js";
import attachGameInfoInteractionHandler from "../../game-info/commands/gameInfoInteractionHandler.js";
import attachGameOverviewInteractionHandler from "../../game-info/commands/gameOverviewInteractionHandler.js";
import attachPlayerCountAnalyticsHandler from "../../player-count/commands/playerCountAnalyticsHandler.js";
import attachPriceCheckInteractionHandler from "../../game-info/commands/priceCheckInteractionHandler.js";
import attachRolePingHandlers from "../../subscriptions/commands/rolePingHandlers.js";
import attachSetInteractionHandler from "../../guild-config/commands/setInteractionHandler.js";
import attachSnoozeInteractionHandler from "../../command-snooze/commands/snoozeInteractionHandler.js";
import attachWatchlistGameSuggestionHandler from "../../admin-records/commands/watchlistGameSuggestionHandler.js";

export function gamesDescriptors(): readonly CommandHandlerDescriptor[] {
  return [
    { id: "player-count", domain: "game-info", build: services => chatInputRoute(buildFromServices(attachPlayerCountAnalyticsHandler.buildCommandHandler, services)) },
    { id: "game-overview", domain: "game-info", build: services => chatInputRoute(buildFromServices(attachGameOverviewInteractionHandler.buildCommandHandler, services)) },
    { id: "coverage-alias", domain: "configuration", build: services => chatInputRoute(buildFromServices(attachCoverageAliasHandler.buildCommandHandler, services)) },
    { id: "configuration", domain: "configuration", build: services => chatInputRoute(buildFromServices(attachConfigInteractionHandler.buildCommandHandler, services)) },
    { id: "watchlist-suggestion", domain: "configuration", build: services => chatInputRoute(buildFromServices(attachWatchlistGameSuggestionHandler.buildCommandHandler, services)) },
    { id: "price-check", domain: "game-info", build: services => chatInputRoute(buildFromServices(attachPriceCheckInteractionHandler.buildCommandHandler, services)) },
    { id: "deal-score", domain: "game-info", build: services => chatInputRoute(buildFromServices(attachDealScoreInteractionHandler.buildCommandHandler, services)) },
    { id: "game-info", domain: "game-info", build: services => chatInputRoute(buildFromServices(attachGameInfoInteractionHandler.buildCommandHandler, services)) },
    { id: "snooze", domain: "configuration", build: services => chatInputRoute(buildFromServices(attachSnoozeInteractionHandler.buildCommandHandler, services)) },
    { id: "set", domain: "configuration", build: services => chatInputRoute(buildFromServices(attachSetInteractionHandler.buildCommandHandler, services)) },
    { id: "role-ping", domain: "configuration", build: services => chatInputRoute(buildFromServices(attachRolePingHandlers.buildCommandHandler, services)) },
    { id: "game-filter", domain: "configuration", build: services => chatInputRoute(buildFromServices(attachGameFilterHandlers.buildCommandHandler, services)) },
  ];
}
