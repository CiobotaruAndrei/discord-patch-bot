"use strict";
import { isCommand, matchesGuildCommand, receivedSubcommand } from "../../command-routing/commandMatch.js";

import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { SubcommandOf } from "../../command-catalog/commandPaths.js";
import type { SubscriptionFamily, SubscriptionContext, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { createStartStopHandlers } from "./startStopCommandFactory.js";
import { createUpdatesSubscriptionFamily } from "./updatesSubscriptionFamily.js";
import { createDiscountsSubscriptionFamily } from "./discountsSubscriptionFamily.js";
import { createDigestSubscriptionFamily } from "./digestSubscriptionFamily.js";
import { createDlcSubscriptionFamily } from "./dlcSubscriptionFamily.js";
import { createPlayerCountSubscriptionFamily } from "./playerCountSubscriptionFamily.js";

import { protectionSubcommandOf } from "../../command-catalog/securitySubcommands.js";

export function createSubscriptionFamilies(deps: SubscriptionInteractionDeps) {
  return {
    updates: createUpdatesSubscriptionFamily(deps),
    reduceri: createDiscountsSubscriptionFamily(deps),
    dlc: createDlcSubscriptionFamily(deps),
    "player-count": createPlayerCountSubscriptionFamily(deps),
    "daily-digest": createDigestSubscriptionFamily(deps)
  } satisfies Partial<Record<SubcommandOf<"start">, SubscriptionFamily>>;
}

function createSubscriptionInteractionHandlers(deps: SubscriptionInteractionDeps) {
  return createStartStopHandlers(deps, createSubscriptionFamilies(deps));
}

export function isSubscriptionStartStop(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "start", "stop") && protectionSubcommandOf(receivedSubcommand(interaction)) === null;
}

function buildSubscriptionCommandHandler(target: SubscriptionContext) {
  const handlers = createSubscriptionInteractionHandlers(target);

  const command: CommandHandler<SubscriptionInteraction> = {
    canHandle: (interaction: unknown): boolean => isSubscriptionStartStop(interaction),
    handle: async (interaction, games) => {
      const di = interaction;
      if (isCommand(di, "start")) return handlers.handleStartInteraction(di, games);
      return handlers.handleStopInteraction(di, games);
    }
  };
  return { handlers, ...command };
}

export default { createSubscriptionInteractionHandlers, buildCommandHandler: buildSubscriptionCommandHandler };
