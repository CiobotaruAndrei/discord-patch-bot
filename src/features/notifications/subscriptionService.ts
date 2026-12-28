"use strict";

import { errorMessage } from "../../shared/errors.js";
import { HASH_VERSION } from "../../native/fuzzy.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";
import { createPlayerCountWatchRepository, forgetGuildPlayerCounts } from "../player-count/playerCountWatchRepository.js";
import type { PlayerCountWatchCleanupModel, PlayerCountWatchModelLike } from "../player-count/playerCountWatchRepository.js";
import { msg, tr } from "../../shared/language/botLanguage.js";

type SubscriptionWriteResult = { matchedCount?: number };

type SubscriptionGuildModel = {
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<SubscriptionWriteResult>;
};

type SubscriptionServiceDeps = {
  GuildModel: SubscriptionGuildModel;
  PlayerCountWatchModel: PlayerCountWatchModelLike & PlayerCountWatchCleanupModel;
  logger: (level: string, context: string, message: string, meta?: unknown) => void;
  OP_UPDATE_OPTS: Record<string, unknown>;
  makeActivationId: () => string;
};

type SubscriptionModuleKind = "updates" | "discounts" | "dlc";

export type StartSubscriptionOutcome =
  | { status: "activated" }
  | { status: "superseded" }
  | { status: "baseline-failed"; error: unknown; keptChannelId?: string };

type ActiveSubscriptionState = {
  subscribed?: boolean | null;
  channelId?: string | null;
  initializing?: boolean | null;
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

type SubscriptionModuleSpec = {
  logContext: string;
  baselineWarnMessage: string;
  subscribedField: string;
  channelField: string;
  initializingField: string;
  activationField: string;
  lastErrorField: string;
  pendingField?: string;
  pendingEmpty?: Record<string, never> | ReadonlyArray<never>;
  seenHashVersionField?: string;
  baselinedKeysField?: string;
};

const MODULE_SPECS: Record<SubscriptionModuleKind, SubscriptionModuleSpec> = {
  updates: {
    logContext: "START_UPDATES",
    baselineWarnMessage: msg("Activat, dar baseline-ul initial a esuat"),
    subscribedField: "subscribed",
    channelField: "notificationChannelId",
    initializingField: "updatesInitializing",
    activationField: "updatesActivationId",
    lastErrorField: "updatesLastError",
    pendingField: "pendingUpdates",
    pendingEmpty: {},
    seenHashVersionField: "seenHashVersionUpdates",
    baselinedKeysField: "updatesBaselinedGames"
  },
  discounts: {
    logContext: "START_DISCOUNTS",
    baselineWarnMessage: msg("Activat, dar baseline-ul de reduceri a esuat"),
    subscribedField: "discountsSubscribed",
    channelField: "discountChannelId",
    initializingField: "discountsInitializing",
    activationField: "discountsActivationId",
    lastErrorField: "discountsLastError",
    pendingField: "pendingDiscounts",
    pendingEmpty: [],
    seenHashVersionField: "seenHashVersionDiscounts",
    baselinedKeysField: "discountsBaselinedStores"
  },
  dlc: {
    logContext: "START_DLC",
    baselineWarnMessage: msg("Activat, dar baseline-ul DLC a esuat"),
    subscribedField: "dlcSubscribed",
    channelField: "dlcChannelId",
    initializingField: "dlcInitializing",
    activationField: "dlcActivationId",
    lastErrorField: "dlcLastError"
  }
};

export function createSubscriptionService(deps: SubscriptionServiceDeps) {
  const { GuildModel, PlayerCountWatchModel, logger, OP_UPDATE_OPTS, makeActivationId } = deps;
  const playerCountWatch = createPlayerCountWatchRepository(PlayerCountWatchModel);

  async function beginActivation(kind: SubscriptionModuleKind, guildId: string, channelId: string): Promise<string> {
    const spec = MODULE_SPECS[kind];
    const activationId = makeActivationId();
    const set: Record<string, unknown> = {
      [spec.subscribedField]: true,
      [spec.channelField]: channelId,
      [spec.initializingField]: true,
      [spec.activationField]: activationId
    };
    if (spec.pendingField) set[spec.pendingField] = spec.pendingEmpty;
    await GuildModel.updateOne(
      { _id: guildId },
      { $set: set, $unset: { [spec.lastErrorField]: "" } },
      { upsert: true, ...OP_UPDATE_OPTS }
    );
    return activationId;
  }

  async function finalizeActivation(kind: SubscriptionModuleKind, guildId: string, channelId: string, activationId: string, baselinedKeys: readonly string[] | void): Promise<boolean> {
    const spec = MODULE_SPECS[kind];
    const set: Record<string, unknown> = { [spec.initializingField]: false };
    if (spec.seenHashVersionField) set[spec.seenHashVersionField] = HASH_VERSION;
    if (spec.baselinedKeysField && baselinedKeys) set[spec.baselinedKeysField] = baselinedKeys;
    const result = await GuildModel.updateOne(
      {
        _id: guildId,
        [spec.subscribedField]: true,
        [spec.channelField]: channelId,
        [spec.activationField]: activationId
      },
      {
        $set: set,
        $unset: { [spec.activationField]: "", [spec.lastErrorField]: "" }
      },
      OP_UPDATE_OPTS
    );
    return matchedDocument(result);
  }

  async function rollbackActivation(kind: SubscriptionModuleKind, guildId: string, channelId: string, activationId: string, error: unknown, previousChannelId: string | null = null): Promise<boolean> {
    const spec = MODULE_SPECS[kind];
    const result = await GuildModel.updateOne(
      { _id: guildId, [spec.activationField]: activationId },
      {
        $set: {
          [spec.subscribedField]: previousChannelId !== null,
          [spec.channelField]: previousChannelId,
          [spec.initializingField]: false,
          [spec.lastErrorField]: { message: errorMessage(error), channelId, at: new Date() }
        },
        $unset: { [spec.activationField]: "" }
      },
      OP_UPDATE_OPTS
    ).catch((rollbackError: unknown) => reportRollbackFailure(spec.logContext, guildId, rollbackError));
    logger("WARN", spec.logContext, spec.baselineWarnMessage, errorMessage(error));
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
    kind: SubscriptionModuleKind,
    guildId: string,
    channelId: string,
    seedBaseline: () => Promise<readonly string[] | void>,
    previousChannelId: string | null = null
  ): Promise<StartSubscriptionOutcome> {
    const activationId = await beginActivation(kind, guildId, channelId);
    try {
      const baselinedKeys = await seedBaseline();
      const finalized = await finalizeActivation(kind, guildId, channelId, activationId, baselinedKeys);
      return finalized ? { status: "activated" } : { status: "superseded" };
    } catch (error: unknown) {
      const rolledBack = await rollbackActivation(kind, guildId, channelId, activationId, error, previousChannelId);
      return baselineFailed(error, rolledBack ? previousChannelId : null);
    }
  }

  async function stopSubscription(kind: SubscriptionModuleKind, guildId: string): Promise<void> {
    const spec = MODULE_SPECS[kind];
    const set: Record<string, unknown> = {
      [spec.subscribedField]: false,
      [spec.channelField]: null,
      [spec.initializingField]: false
    };
    if (spec.pendingField) set[spec.pendingField] = spec.pendingEmpty;
    await GuildModel.updateOne({ _id: guildId }, {
      $set: set,
      $unset: { [spec.activationField]: "" }
    }, OP_UPDATE_OPTS);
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
    await GuildModel.updateOne(
      { _id: guildId },
      {
        $set: {
          playerCountSubscribed: false,
          playerCountChannelId: channelId,
          playerCountInitializing: true,
          playerCountActivationId: activationId,
          playerCountGames: []
        },
        $unset: { playerCountLastError: "" }
      },
      { upsert: true, ...OP_UPDATE_OPTS }
    );
    try {
      await forgetGuildPlayerCounts(PlayerCountWatchModel, guildId);
      const baseline = await seedBaseline();
      const result = await GuildModel.updateOne(
        { _id: guildId, playerCountActivationId: activationId, playerCountInitializing: true },
        {
          $set: {
            playerCountSubscribed: true,
            playerCountInitializing: false
          },
          $unset: { playerCountActivationId: "" }
        },
        OP_UPDATE_OPTS
      );
      if (!matchedDocument(result)) return { status: "superseded" };
      await savePlayerCountBaseline(guildId, baseline);
      return { status: "activated" };
    } catch (error: unknown) {
      const rolledBack = await GuildModel.updateOne(
        { _id: guildId, playerCountActivationId: activationId },
        {
          $set: {
            playerCountSubscribed: previousChannelId !== null,
            playerCountChannelId: previousChannelId,
            playerCountInitializing: false,
            playerCountLastError: { message: errorMessage(error), channelId, at: new Date() }
          },
          $unset: { playerCountActivationId: "" }
        },
        OP_UPDATE_OPTS
      ).catch((rollbackError: unknown) => reportRollbackFailure("START_PLAYER_COUNT", guildId, rollbackError));
      logger("WARN", "START_PLAYER_COUNT", "Baseline-ul player-count a esuat", errorMessage(error));
      return baselineFailed(error, matchedDocument(rolledBack) ? previousChannelId : null);
    }
  }

  async function stopPlayerCount(guildId: string): Promise<void> {
    await GuildModel.updateOne(
      { _id: guildId },
      {
        $set: {
          playerCountSubscribed: false,
          playerCountChannelId: null,
          playerCountInitializing: false,
          playerCountGames: []
        },
        $unset: { playerCountActivationId: "" }
      },
      OP_UPDATE_OPTS
    );
    await forgetGuildPlayerCounts(PlayerCountWatchModel, guildId);
  }

  return {
    startUpdates: (guildId: string, channelId: string, seedBaseline: () => Promise<readonly string[] | void>, previousChannelId: string | null = null) =>
      startSubscription("updates", guildId, channelId, seedBaseline, previousChannelId),
    stopUpdates: (guildId: string) => stopSubscription("updates", guildId),
    startDiscounts: (guildId: string, channelId: string, seedBaseline: () => Promise<readonly string[] | void>, previousChannelId: string | null = null) =>
      startSubscription("discounts", guildId, channelId, seedBaseline, previousChannelId),
    stopDiscounts: (guildId: string) => stopSubscription("discounts", guildId),
    startDlc: (guildId: string, channelId: string, seedBaseline: () => Promise<void>, previousChannelId: string | null = null) =>
      startSubscription("dlc", guildId, channelId, seedBaseline, previousChannelId),
    stopDlc: (guildId: string) => stopSubscription("dlc", guildId),
    startPlayerCount,
    stopPlayerCount,
    rollbackActivation
  };
}
