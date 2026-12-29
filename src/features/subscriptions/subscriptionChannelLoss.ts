import type { ChannelLossSpec } from "../notification-delivery/channelLoss.js";
import { stopSubscriptionAfterChannelLoss, type SubscriptionKind } from "./subscriptionStateRepository.js";

export const SUBSCRIPTION_CHANNEL_LOSS: Record<SubscriptionKind, ChannelLossSpec> = {
  updates: {
    stop: (model, guildId, channelId, message, options) => stopSubscriptionAfterChannelLoss(model, "updates", guildId, channelId, message, options),
    alertKind: "discord:updates-channel-disabled",
    alertTitle: "Notificarile de update-uri au fost oprite automat"
  },
  discounts: {
    stop: (model, guildId, channelId, message, options) => stopSubscriptionAfterChannelLoss(model, "discounts", guildId, channelId, message, options),
    alertKind: "discord:discounts-channel-disabled",
    alertTitle: "Alertele de reduceri au fost oprite automat"
  },
  dlc: {
    stop: (model, guildId, channelId, message, options) => stopSubscriptionAfterChannelLoss(model, "dlc", guildId, channelId, message, options),
    alertKind: "discord:dlc-channel-disabled",
    alertTitle: "Notificarile DLC au fost oprite automat"
  }
};
