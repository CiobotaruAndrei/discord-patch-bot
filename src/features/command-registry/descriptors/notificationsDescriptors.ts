import { DLC_HANDLER_KEYS } from "../../command-handlers/dlcInteractionHandler.js";
import { FUTURE_RELEASE_HANDLER_KEYS } from "../../command-handlers/futureReleaseInteractionHandler.js";
import { PRICE_ALERT_HANDLER_KEYS } from "../../command-handlers/priceAlertInteractionHandler.js";
import attachPersonalPriceAlertHandler, { PERSONAL_PRICE_ALERT_HANDLER_KEYS } from "../../command-handlers/personalPriceAlertHandler.js";
import { SUBSCRIPTION_HANDLER_KEYS } from "../../command-handlers/subscriptionNotificationHandlers.js";
import { TEMPLATE_PREVIEW_HANDLER_KEYS } from "../../command-handlers/templateAndNotificationPreviewHandler.js";
import { YOUTUBE_HANDLER_KEYS } from "../../command-handlers/youtubeInteractionHandler.js";
import { chatInputOrButtonRoute, chatInputRoute } from "../../command-routing/commandHandler.js";
import type { DefineDescriptor, AnyCommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import attachDlcInteractionHandler from "../../command-handlers/dlcInteractionHandler.js";
import attachFutureReleaseInteractionHandler from "../../command-handlers/futureReleaseInteractionHandler.js";
import attachPriceAlertInteractionHandler from "../../command-handlers/priceAlertInteractionHandler.js";
import attachSetupInteractionHandler, { SETUP_HANDLER_KEYS } from "../../command-handlers/setupInteractionHandler.js";
import attachSubscriptionNotificationHandlers from "../../command-handlers/subscriptionNotificationHandlers.js";
import attachTemplatePreviewHandler from "../../command-handlers/templateAndNotificationPreviewHandler.js";
import attachYouTubeInteractionHandler from "../../command-handlers/youtubeInteractionHandler.js";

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
