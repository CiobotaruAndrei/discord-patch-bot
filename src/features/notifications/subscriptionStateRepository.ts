"use strict";

import { HASH_VERSION } from "../../native/fuzzy.js";
import { errorMessage } from "../../shared/errors.js";
import { subscriptionFilterFor } from "../../shared/notificationKinds.js";
import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildConfigWriteModelLike } from "../guild-config/guildConfigRepository.js";
import type { PendingDiscount, PendingUpdate } from "../guild-config/notificationSettingsTypes.js";

export type SubscriptionKind = "updates" | "discounts" | "dlc";
export type SeenHashVersionField = "seenHashVersionUpdates" | "seenHashVersionDiscounts";
type WriteOptions = Record<string, unknown>;

interface SubscriptionFields {
  subscribed: string;
  channel: string;
  initializing: string;
  activation: string;
  lastError: string;
  baselinedKeys?: string;
  emptyQueue: () => Record<string, unknown>;
  finishedBaseline: () => Record<string, unknown>;
  rebaseline: () => Record<string, unknown>;
}

export interface DiscountFilters {
  minDiscountPercent?: number;
  maxAbsolutePrice?: number;
  includeFreeGames?: boolean;
  includePaidDiscounts?: boolean;
  currency?: CurrencyCode | string;
  enabledStores?: string[];
}

export interface UpdateQueueState {
  pendingUpdates: Record<string, PendingUpdate[]>;
  lastProcessedGameKey?: string;
}

export function updateRebaseline(): { updatesBaselinedGames: never[]; pendingUpdates: Record<string, never> } {
  return { updatesBaselinedGames: [], pendingUpdates: {} };
}

export function discountRebaseline(): { seenHashVersionDiscounts: number; pendingDiscounts: never[] } {
  return { seenHashVersionDiscounts: 0, pendingDiscounts: [] };
}

export function dlcRebaseline(): { dlcBaselinedGames: never[] } {
  return { dlcBaselinedGames: [] };
}

const SUBSCRIPTION_FIELDS: Record<SubscriptionKind, SubscriptionFields> = {
  updates: {
    subscribed: "subscribed",
    channel: "notificationChannelId",
    initializing: "updatesInitializing",
    activation: "updatesActivationId",
    lastError: "updatesLastError",
    baselinedKeys: "updatesBaselinedGames",
    emptyQueue: () => ({ pendingUpdates: {} }),
    finishedBaseline: () => ({ seenHashVersionUpdates: HASH_VERSION }),
    rebaseline: updateRebaseline
  },
  discounts: {
    subscribed: "discountsSubscribed",
    channel: "discountChannelId",
    initializing: "discountsInitializing",
    activation: "discountsActivationId",
    lastError: "discountsLastError",
    baselinedKeys: "discountsBaselinedStores",
    emptyQueue: () => ({ pendingDiscounts: [] }),
    finishedBaseline: () => ({ seenHashVersionDiscounts: HASH_VERSION }),
    rebaseline: discountRebaseline
  },
  dlc: {
    subscribed: "dlcSubscribed",
    channel: "dlcChannelId",
    initializing: "dlcInitializing",
    activation: "dlcActivationId",
    lastError: "dlcLastError",
    emptyQueue: () => ({}),
    finishedBaseline: () => ({}),
    rebaseline: dlcRebaseline
  }
};

export async function beginActivation(
  GuildModel: GuildConfigWriteModelLike,
  kind: SubscriptionKind,
  guildId: string,
  channelId: string,
  activationId: string,
  options: WriteOptions
): Promise<void> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        [fields.subscribed]: true,
        [fields.channel]: channelId,
        [fields.initializing]: true,
        [fields.activation]: activationId,
        ...fields.emptyQueue()
      },
      $unset: { [fields.lastError]: "" }
    },
    { upsert: true, ...options }
  );
}

export function finishActivation(
  GuildModel: GuildConfigWriteModelLike,
  kind: SubscriptionKind,
  guildId: string,
  channelId: string,
  activationId: string,
  baselinedKeys: readonly string[] | void,
  options: WriteOptions
): Promise<WriteCounts> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  return GuildModel.updateOne(
    { _id: guildId, [fields.subscribed]: true, [fields.channel]: channelId, [fields.activation]: activationId },
    {
      $set: {
        [fields.initializing]: false,
        ...fields.finishedBaseline(),
        ...(fields.baselinedKeys && baselinedKeys ? { [fields.baselinedKeys]: baselinedKeys } : {})
      },
      $unset: { [fields.activation]: "", [fields.lastError]: "" }
    },
    options
  );
}

export function undoActivation(
  GuildModel: GuildConfigWriteModelLike,
  kind: SubscriptionKind,
  guildId: string,
  failed: { channelId: string; activationId: string; error: unknown },
  previousChannelId: string | null,
  options: WriteOptions
): Promise<WriteCounts> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  return GuildModel.updateOne(
    { _id: guildId, [fields.activation]: failed.activationId },
    {
      $set: {
        [fields.subscribed]: previousChannelId !== null,
        [fields.channel]: previousChannelId,
        [fields.initializing]: false,
        [fields.lastError]: { message: errorMessage(failed.error), channelId: failed.channelId, at: new Date() }
      },
      $unset: { [fields.activation]: "" }
    },
    options
  );
}

export function resumeActivation(
  GuildModel: GuildConfigWriteModelLike,
  kind: SubscriptionKind,
  guildId: string,
  activationId: string | null
): Promise<WriteCounts> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  return GuildModel.updateOne(
    { _id: guildId, [fields.initializing]: true, [fields.activation]: activationId },
    { $set: { ...fields.rebaseline(), [fields.initializing]: false }, $unset: { [fields.activation]: "" } }
  );
}

export async function stopSubscription(
  GuildModel: GuildConfigWriteModelLike,
  kind: SubscriptionKind,
  guildId: string,
  options: WriteOptions
): Promise<void> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        [fields.subscribed]: false,
        [fields.channel]: null,
        [fields.initializing]: false,
        ...fields.emptyQueue()
      },
      $unset: { [fields.activation]: "" }
    },
    options
  );
}

export function stopSubscriptionAfterChannelLoss(
  GuildModel: GuildConfigWriteModelLike,
  kind: SubscriptionKind,
  guildId: string,
  channelId: string,
  message: string,
  options?: WriteOptions
): Promise<WriteCounts> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  return GuildModel.updateOne(
    { _id: guildId, [fields.channel]: channelId },
    {
      $set: {
        [fields.subscribed]: false,
        [fields.channel]: null,
        [fields.initializing]: false,
        [fields.lastError]: { message, channelId, at: new Date() }
      }
    },
    options
  );
}

export function saveSeenHashVersion(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  field: SeenHashVersionField,
  version: number,
  options: WriteOptions
): Promise<WriteCounts> {
  return GuildModel.updateOne({ _id: guildId }, { $set: { [field]: version } }, options);
}

export async function saveBaselinedGames(GuildModel: GuildConfigWriteModelLike, guildId: string, gameKeys: readonly string[]): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { updatesBaselinedGames: gameKeys } });
}

export async function saveBaselinedStores(GuildModel: GuildConfigWriteModelLike, guildId: string, stores: readonly string[]): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { discountsBaselinedStores: stores } });
}

export async function saveFirstDlcBaseline(GuildModel: GuildConfigWriteModelLike, guildId: string, gameKeys: readonly string[]): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { dlcBaselineSeeded: true, dlcBaselinedGames: gameKeys } });
}

export async function saveBaselinedDlcGames(GuildModel: GuildConfigWriteModelLike, guildId: string, gameKeys: readonly string[]): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { dlcBaselinedGames: gameKeys } });
}

export function saveUpdateQueue(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  channelId: string,
  queue: UpdateQueueState
): Promise<WriteCounts> {
  return GuildModel.updateOne(subscriptionFilterFor({ kind: "update", guildId, channelId }), { $set: { ...queue } });
}

export function saveDiscountQueue(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  channelId: string,
  pending: readonly PendingDiscount[]
): Promise<WriteCounts> {
  return GuildModel.updateOne(
    { ...subscriptionFilterFor({ kind: "discount", guildId, channelId }), seenHashVersionDiscounts: HASH_VERSION },
    { $set: { pendingDiscounts: pending } }
  );
}

export async function saveDiscountFilters(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  filters: DiscountFilters,
  currencyChanged: boolean
): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $set: { ...filters, pendingDiscounts: [], ...(currencyChanged ? discountRebaseline() : {}) } },
    { upsert: true }
  );
}
