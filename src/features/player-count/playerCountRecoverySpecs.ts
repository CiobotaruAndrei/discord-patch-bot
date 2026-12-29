import type { ChannelLossSpec } from "../notification-delivery/channelLoss.js";
import type { ActivationRecoverySpec } from "../notification-delivery/interruptedActivations.js";
import { finishPlayerCountActivation, stopPlayerCountAfterChannelLoss } from "./playerCountSubscriptionRepository.js";

export const PLAYER_COUNT_CHANNEL_LOSS: ChannelLossSpec = {
  stop: stopPlayerCountAfterChannelLoss,
  alertKind: "discord:player-count-channel-disabled",
  alertTitle: "Alertele player-count au fost oprite automat"
};

export const PLAYER_COUNT_ACTIVATION: ActivationRecoverySpec = {
  kind: "player-count",
  initializing: "playerCountInitializing",
  activationId: "playerCountActivationId",
  resume: finishPlayerCountActivation
};
