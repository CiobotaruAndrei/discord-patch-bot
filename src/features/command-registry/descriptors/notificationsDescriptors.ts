import attachPersonalPriceAlertHandler from "../../personal-alerts/commands/personalPriceAlertHandler.js";
import { chatInputOrButtonRoute, chatInputRoute } from "../../command-routing/commandHandler.js";
import type { CommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import { buildFromServices } from "../../../shared/serviceComposition.js";
import attachDlcInteractionHandler from "../../dlc/commands/dlcInteractionHandler.js";
import attachFutureReleaseInteractionHandler from "../../future-release/commands/futureReleaseInteractionHandler.js";
import attachPriceAlertInteractionHandler from "../../price-alerts/commands/priceAlertInteractionHandler.js";
import attachSetupInteractionHandler from "../../guild-config/commands/setupInteractionHandler.js";
import attachSubscriptionNotificationHandlers from "../../subscriptions/commands/subscriptionNotificationHandlers.js";
import attachTemplatePreviewHandler from "../../notification-templates/commands/templateAndNotificationPreviewHandler.js";
import attachYouTubeInteractionHandler from "../../youtube/commands/youtubeInteractionHandler.js";

export function notificationsDescriptors(): readonly CommandHandlerDescriptor[] {
  return [
    { id: "template-preview", domain: "notifications", build: services => chatInputRoute(buildFromServices(attachTemplatePreviewHandler.buildCommandHandler, services)) },
    { id: "dlc", domain: "notifications", build: services => chatInputRoute(buildFromServices(attachDlcInteractionHandler.buildCommandHandler, services)) },
    { id: "price-alert", domain: "notifications", build: services => chatInputRoute(buildFromServices(attachPriceAlertInteractionHandler.buildCommandHandler, services)) },
    { id: "personal-price-alert", domain: "notifications", build: services => chatInputOrButtonRoute(buildFromServices(attachPersonalPriceAlertHandler.buildCommandHandler, services)) },
    { id: "future-release", domain: "notifications", build: services => chatInputRoute(buildFromServices(attachFutureReleaseInteractionHandler.buildCommandHandler, services)) },
    { id: "youtube", domain: "youtube", build: services => chatInputRoute(buildFromServices(attachYouTubeInteractionHandler.buildCommandHandler, services)) },
    { id: "setup", domain: "notifications", build: services => chatInputRoute(buildFromServices(attachSetupInteractionHandler.buildCommandHandler, services)) },
    { id: "subscription", domain: "notifications", build: services => chatInputRoute(buildFromServices(attachSubscriptionNotificationHandlers.buildCommandHandler, services)) },
  ];
}
