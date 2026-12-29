import type { ChannelLossSpec } from "../notification-delivery/channelLoss.js";
import { stopDigestAfterChannelLoss } from "./digestSettingsRepository.js";

export const DAILY_DIGEST_CHANNEL_LOSS: ChannelLossSpec = {
  stop: stopDigestAfterChannelLoss,
  alertKind: "discord:digest-channel-disabled",
  alertTitle: "Rezumatul zilnic a fost oprit automat; notificarile vin din nou imediat"
};
