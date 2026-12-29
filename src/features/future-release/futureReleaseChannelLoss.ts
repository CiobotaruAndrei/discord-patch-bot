import type { ChannelLossSpec } from "../notification-delivery/channelLoss.js";
import { stopFutureReleaseAfterChannelLoss } from "./futureReleaseGamesRepository.js";

export const FUTURE_RELEASE_CHANNEL_LOSS: ChannelLossSpec = {
  stop: stopFutureReleaseAfterChannelLoss,
  alertKind: "discord:future-release-channel-disabled",
  alertTitle: "Notificarile future-release au fost oprite automat"
};
