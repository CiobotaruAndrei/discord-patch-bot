import type { ActivationRecoverySpec } from "../notification-delivery/interruptedActivations.js";
import { resumeActivation, type SubscriptionKind } from "./subscriptionStateRepository.js";

export const SUBSCRIPTION_ACTIVATIONS: Record<SubscriptionKind, ActivationRecoverySpec> = {
  updates: {
    kind: "updates",
    initializing: "updatesInitializing",
    activationId: "updatesActivationId",
    resume: (model, guildId, activationId) => resumeActivation(model, "updates", guildId, activationId)
  },
  discounts: {
    kind: "discounts",
    initializing: "discountsInitializing",
    activationId: "discountsActivationId",
    resume: (model, guildId, activationId) => resumeActivation(model, "discounts", guildId, activationId)
  },
  dlc: {
    kind: "dlc",
    initializing: "dlcInitializing",
    activationId: "dlcActivationId",
    resume: (model, guildId, activationId) => resumeActivation(model, "dlc", guildId, activationId)
  }
};
