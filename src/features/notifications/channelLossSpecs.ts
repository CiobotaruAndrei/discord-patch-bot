import { stopFutureReleaseAfterChannelLoss } from "../future-release/futureReleaseGamesRepository.js";
import type { ChannelLossSpec } from "../notification-delivery/channelLoss.js";
import { stopDigestAfterChannelLoss } from "./digestSettingsRepository.js";
import { stopSubscriptionAfterChannelLoss } from "./subscriptionStateRepository.js";

export const CHANNEL_LOSS_SPECS = {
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
  },
  futureRelease: {
    stop: stopFutureReleaseAfterChannelLoss,
    alertKind: "discord:future-release-channel-disabled",
    alertTitle: "Notificarile future-release au fost oprite automat"
  },
  digest: {
    stop: stopDigestAfterChannelLoss,
    alertKind: "discord:digest-channel-disabled",
    alertTitle: "Rezumatul zilnic a fost oprit automat; notificarile vin din nou imediat"
  }
} satisfies Record<string, ChannelLossSpec>;
