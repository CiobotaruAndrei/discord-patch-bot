"use strict";
import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { createInteractionErrorPayload } from "./interactionErrorPayload.js";

import { readGuildCommand } from "../command-registry/commandMatch.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import type { SubscriptionContext, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { createStartStopHandlers } from "./startStopCommandFactory.js";
import { createUpdatesSubscriptionFamily } from "./updatesSubscriptionFamily.js";
import { createDiscountsSubscriptionFamily } from "./discountsSubscriptionFamily.js";
import { createDigestSubscriptionFamily } from "./digestSubscriptionFamily.js";
import { createDlcSubscriptionFamily } from "./dlcSubscriptionFamily.js";
import { createPlayerCountSubscriptionFamily } from "./playerCountSubscriptionFamily.js";

import { errorDetail } from "../../shared/errors.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { START_STOP_TOGGLE_FIELDS } from "../command-security/securityCommandFields.js";

export function createSubscriptionFamilies(deps: SubscriptionInteractionDeps) {
  return {
    updates: createUpdatesSubscriptionFamily(deps),
    reduceri: createDiscountsSubscriptionFamily(deps),
    dlc: createDlcSubscriptionFamily(deps),
    "player-count": createPlayerCountSubscriptionFamily(deps),
    "daily-digest": createDigestSubscriptionFamily(deps)
  };
}

function createSubscriptionInteractionHandlers(deps: SubscriptionInteractionDeps) {
  return createStartStopHandlers(deps, createSubscriptionFamilies(deps));
}

export function isSubscriptionStartStop(interaction: unknown): boolean {
  const route = readGuildCommand(interaction);
  if (route?.commandName !== "start" && route?.commandName !== "stop") return false;
  return !Object.hasOwn(START_STOP_TOGGLE_FIELDS, route.subcommand ?? "");
}


function buildSubscriptionCommandHandler(target: SubscriptionContext) {
  const handlers = createSubscriptionInteractionHandlers({
    GuildModel: target.GuildModel,
    PlayerCountWatchModel: target.PlayerCountWatchModel,
    logger: target.logger,
    getGuildSettings: target.getGuildSettings,
    DEFAULT_CURRENCY: target.DEFAULT_CURRENCY,
    getLatestForAllGames: target.getLatestForAllGames,
    fetchDeals: target.fetchDeals,
    dealHash: target.dealHash,
    seedSeenUpdates: target.seedSeenUpdates,
    seedSeenDiscounts: target.seedSeenDiscounts,
    seedBaselineDlc: target.seedBaselineDlc,
    fetchSteamCurrentPlayers: target.fetchSteamCurrentPlayers,
    DEALS_HISTORY_LIMIT: target.DEALS_HISTORY_LIMIT,
    OP_UPDATE_OPTS: target.OP_UPDATE_OPTS,
    setDealsCache: target.setDealsCache,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    canSendEmbeds: target.canSendEmbeds,
    listMissingChannelPerms: target.listMissingChannelPerms,
    missingChannelPermsMessage: target.missingChannelPermsMessage,
    makeActivationId: target.makeActivationId,
    formatUserError: target.formatUserError
  });

  const command: CommandHandler<SubscriptionInteraction> = {
    canHandle: (interaction: unknown): boolean => isSubscriptionStartStop(interaction),
    handle: async (interaction, games) => {
      const di = interaction;
      try {
        if (di.commandName === "start") return await handlers.handleStartInteraction(di, games);
        return await handlers.handleStopInteraction(di, games);
      } catch (err: unknown) {
        target.logger?.("ERROR", "SUBSCRIPTION_INTERACTION", "Eroare in handler-ul de start/stop", errorDetail(err));
        const payload = createInteractionErrorPayload(target.MessageFlags);
        try {
          if ((di.deferred || di.replied) && typeof di.followUp === "function") await di.followUp(payload);
          else if (typeof di.reply === "function") await di.reply(payload);
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default { createSubscriptionInteractionHandlers, buildCommandHandler: buildSubscriptionCommandHandler };

export const SUBSCRIPTION_HANDLER_KEYS = [
  "DEALS_HISTORY_LIMIT",
  "DEFAULT_CURRENCY",
  "GuildModel",
  "PlayerCountWatchModel",
  "MessageFlags",
  "OP_UPDATE_OPTS",
  "canSendEmbeds",
  "dealHash",
  "fetchDeals",
  "fetchSteamCurrentPlayers",
  "formatUserError",
  "getGuildSettings",
  "getLatestForAllGames",
  "listMissingChannelPerms",
  "logger",
  "makeActivationId",
  "missingChannelPermsMessage",
  "safeDefer",
  "safeEdit",
  "seedBaselineDlc",
  "seedSeenDiscounts",
  "seedSeenUpdates",
  "setDealsCache"
] as const;

export type SubscriptionKeysProof = Proven<ExactKeys<Parameters<typeof buildSubscriptionCommandHandler>[0], typeof SUBSCRIPTION_HANDLER_KEYS>>;
