import { DLC_HANDLER_KEYS } from "../../dlc/commands/dlcInteractionHandler.js";
import { FUTURE_RELEASE_HANDLER_KEYS } from "../../future-release/commands/futureReleaseInteractionHandler.js";
import { PRICE_ALERT_HANDLER_KEYS } from "../../price-alerts/commands/priceAlertInteractionHandler.js";
import attachPersonalPriceAlertHandler, { PERSONAL_PRICE_ALERT_HANDLER_KEYS } from "../../personal-alerts/commands/personalPriceAlertHandler.js";
import { SUBSCRIPTION_HANDLER_KEYS } from "../../subscriptions/commands/subscriptionNotificationHandlers.js";
import { TEMPLATE_PREVIEW_HANDLER_KEYS } from "../../notification-templates/commands/templateAndNotificationPreviewHandler.js";
import { YOUTUBE_HANDLER_KEYS } from "../../youtube/commands/youtubeInteractionHandler.js";
import { chatInputOrButtonRoute, chatInputRoute } from "../../command-routing/commandHandler.js";
import type { DefineDescriptor, AnyCommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import attachDlcInteractionHandler from "../../dlc/commands/dlcInteractionHandler.js";
import attachFutureReleaseInteractionHandler from "../../future-release/commands/futureReleaseInteractionHandler.js";
import attachPriceAlertInteractionHandler from "../../price-alerts/commands/priceAlertInteractionHandler.js";
import attachSetupInteractionHandler, { SETUP_HANDLER_KEYS } from "../../guild-config/commands/setupInteractionHandler.js";
import attachSubscriptionNotificationHandlers from "../../subscriptions/commands/subscriptionNotificationHandlers.js";
import attachTemplatePreviewHandler from "../../notification-templates/commands/templateAndNotificationPreviewHandler.js";
import attachYouTubeInteractionHandler from "../../youtube/commands/youtubeInteractionHandler.js";

export function notificationsDescriptors(
  define: DefineDescriptor
): readonly AnyCommandHandlerDescriptor[] {
  return [
    define({ id: "template-preview", needs: TEMPLATE_PREVIEW_HANDLER_KEYS, domain: "notifications", build: context => chatInputRoute(attachTemplatePreviewHandler.buildCommandHandler(context)) }),
    define({ id: "dlc", needs: DLC_HANDLER_KEYS, domain: "notifications", build: context => chatInputRoute(attachDlcInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "price-alert", needs: PRICE_ALERT_HANDLER_KEYS, domain: "notifications", build: context => chatInputRoute(attachPriceAlertInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "personal-price-alert", needs: PERSONAL_PRICE_ALERT_HANDLER_KEYS, domain: "notifications", build: context => chatInputOrButtonRoute(attachPersonalPriceAlertHandler.buildCommandHandler(context)) }),
    define({ id: "future-release", needs: FUTURE_RELEASE_HANDLER_KEYS, domain: "notifications", build: context => chatInputRoute(attachFutureReleaseInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "youtube", needs: YOUTUBE_HANDLER_KEYS, domain: "youtube", build: context => chatInputRoute(attachYouTubeInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "setup", needs: SETUP_HANDLER_KEYS, domain: "notifications", build: context => chatInputRoute(attachSetupInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "subscription", needs: SUBSCRIPTION_HANDLER_KEYS, domain: "notifications", build: context => chatInputRoute(attachSubscriptionNotificationHandlers.buildCommandHandler(context)) }),
  ];
}
