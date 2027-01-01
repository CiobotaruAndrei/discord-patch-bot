"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import { errorMessage } from "../../shared/errors.js";
import { beginActivation, finishActivation, stopSubscription, undoActivation, type SubscriptionKind } from "./subscriptionStateRepository.js";
import {
  beginPlayerCountActivation, finishPlayerCountActivation, stopPlayerCountSubscription, undoPlayerCountActivation
} from "../player-count/playerCountSubscriptionRepository.js";
import type { GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";
import { createPlayerCountWatchRepository, forgetGuildPlayerCounts } from "../player-count/playerCountWatchRepository.js";
import type { PlayerCountWatchCleanupModel, PlayerCountWatchModelLike } from "../player-count/playerCountWatchRepository.js";
import { tr } from "../../shared/language/botLanguage.js";

type SubscriptionServiceDeps = {
  GuildModel: GuildWriteModel;
  PlayerCountWatchModel: PlayerCountWatchModelLike & PlayerCountWatchCleanupModel;
  logger: LoggerFunction;
  OP_UPDATE_OPTS: Record<string, unknown>;
  makeActivationId: () => string;
};

export type StartSubscriptionOutcome =
  | { status: "activated" }
  | { status: "superseded" }
  | { status: "baseline-failed"; error: unknown; keptChannelId?: string };

type ActiveSubscriptionState = {
  subscribed?: boolean | null | undefined;
  channelId?: string | null | undefined;
  initializing?: boolean | null | undefined;
};

export function activeSubscriptionChannel(state: ActiveSubscriptionState): string | null {
  return state.subscribed === true && state.initializing !== true && state.channelId ? state.channelId : null;
}

export function baselineFailureText(formatted: string, keptChannelId: string | undefined): string {
  return keptChannelId ? tr`${formatted}\nAbonamentul de dinainte ramane activ in <#${keptChannelId}>.` : formatted;
}

type PlayerCountBaseline = {
  gameKey: string;
  appId: string;
  playerCount: number;
  fetchedAt: Date;
};

const MODULE_LOGS: Record<SubscriptionKind, { context: string; baselineWarnMessage: string }> = {
  updates: { context: "START_UPDATES", baselineWarnMessage: "Activat, dar baseline-ul initial a esuat" },
  discounts: { context: "START_DISCOUNTS", baselineWarnMessage: "Activat, dar baseline-ul de reduceri a esuat" },
  dlc: { context: "START_DLC", baselineWarnMessage: "Activat, dar baseline-ul DLC a esuat" }
};

export function createSubscriptionService(deps: SubscriptionServiceDeps) {
  const { GuildModel, PlayerCountWatchModel, logger, OP_UPDATE_OPTS, makeActivationId } = deps;
  const playerCountWatch = createPlayerCountWatchRepository(PlayerCountWatchModel);

  async function rollbackActivation(kind: SubscriptionKind, guildId: string, channelId: string, activationId: string, error: unknown, previousChannelId: string | null = null): Promise<boolean> {
    const log = MODULE_LOGS[kind];
    const result = await undoActivation(GuildModel, kind, guildId, { channelId, activationId, error }, previousChannelId, OP_UPDATE_OPTS)
      .catch((rollbackError: unknown) => reportRollbackFailure(log.context, guildId, rollbackError));
    logger("WARN", log.context, log.baselineWarnMessage, errorMessage(error));
    return matchedDocument(result);
  }

  function reportRollbackFailure(logContext: string, guildId: string, error: unknown): null {
    logger("ERROR", logContext, `Starea de dinaintea pornirii nu a putut fi refacuta pentru guild ${guildId}; pornirea neterminata se reia automat la verificarile periodice`, errorMessage(error));
    return null;
  }

  function baselineFailed(error: unknown, keptChannelId: string | null): StartSubscriptionOutcome {
    return keptChannelId ? { status: "baseline-failed", error, keptChannelId } : { status: "baseline-failed", error };
  }

  async function startSubscription(
    kind: SubscriptionKind,
    guildId: string,
    channelId: string,
    seedBaseline: () => Promise<readonly string[] | void>,
    previousChannelId: string | null = null
  ): Promise<StartSubscriptionOutcome> {
    const activationId = makeActivationId();
    await beginActivation(GuildModel, kind, guildId, channelId, activationId, OP_UPDATE_OPTS);
    try {
      const baselinedKeys = await seedBaseline();
      const finished = await finishActivation(GuildModel, kind, guildId, channelId, activationId, baselinedKeys, OP_UPDATE_OPTS);
      return matchedDocument(finished) ? { status: "activated" } : { status: "superseded" };
    } catch (error: unknown) {
      const rolledBack = await rollbackActivation(kind, guildId, channelId, activationId, error, previousChannelId);
      return baselineFailed(error, rolledBack ? previousChannelId : null);
    }
  }

  async function savePlayerCountBaseline(guildId: string, baseline: readonly PlayerCountBaseline[]): Promise<void> {
    try {
      await Promise.all(baseline.map(entry => playerCountWatch.seedMeasurement({ guildId, ...entry })));
    } catch (error: unknown) {
      logger("WARN", "START_PLAYER_COUNT", "Linia de start player-count nu a fost salvata; o va seta prima verificare", errorMessage(error));
    }
  }

  async function startPlayerCount(
    guildId: string,
    channelId: string,
    seedBaseline: () => Promise<PlayerCountBaseline[]>,
    previousChannelId: string | null = null
  ): Promise<StartSubscriptionOutcome> {
    const activationId = makeActivationId();
    await beginPlayerCountActivation(GuildModel, guildId, channelId, activationId, OP_UPDATE_OPTS);
    try {
      await forgetGuildPlayerCounts(PlayerCountWatchModel, guildId);
      const baseline = await seedBaseline();
      const result = await finishPlayerCountActivation(GuildModel, guildId, activationId, OP_UPDATE_OPTS);
      if (!matchedDocument(result)) return { status: "superseded" };
      await savePlayerCountBaseline(guildId, baseline);
      return { status: "activated" };
    } catch (error: unknown) {
      const rolledBack = await undoPlayerCountActivation(GuildModel, guildId, { channelId, activationId, error }, previousChannelId, OP_UPDATE_OPTS)
        .catch((rollbackError: unknown) => reportRollbackFailure("START_PLAYER_COUNT", guildId, rollbackError));
      logger("WARN", "START_PLAYER_COUNT", "Baseline-ul player-count a esuat", errorMessage(error));
      return baselineFailed(error, matchedDocument(rolledBack) ? previousChannelId : null);
    }
  }

  async function stopPlayerCount(guildId: string): Promise<void> {
    await stopPlayerCountSubscription(GuildModel, guildId, OP_UPDATE_OPTS);
    await forgetGuildPlayerCounts(PlayerCountWatchModel, guildId);
  }

  return {
    startUpdates: (guildId: string, channelId: string, seedBaseline: () => Promise<readonly string[] | void>, previousChannelId: string | null = null) =>
      startSubscription("updates", guildId, channelId, seedBaseline, previousChannelId),
    stopUpdates: (guildId: string) => stopSubscription(GuildModel, "updates", guildId, OP_UPDATE_OPTS),
    startDiscounts: (guildId: string, channelId: string, seedBaseline: () => Promise<readonly string[] | void>, previousChannelId: string | null = null) =>
      startSubscription("discounts", guildId, channelId, seedBaseline, previousChannelId),
    stopDiscounts: (guildId: string) => stopSubscription(GuildModel, "discounts", guildId, OP_UPDATE_OPTS),
    startDlc: (guildId: string, channelId: string, seedBaseline: () => Promise<void>, previousChannelId: string | null = null) =>
      startSubscription("dlc", guildId, channelId, seedBaseline, previousChannelId),
    stopDlc: (guildId: string) => stopSubscription(GuildModel, "dlc", guildId, OP_UPDATE_OPTS),
    startPlayerCount,
    stopPlayerCount,
    rollbackActivation
  };
}
