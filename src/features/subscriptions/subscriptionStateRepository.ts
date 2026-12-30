"use strict";

import { HASH_VERSION } from "../../native/typescriptFallbacks.js";
import { dateNow } from "../../shared/clock.js";
import { errorMessage } from "../../shared/errors.js";
import { subscriptionFilterFor } from "../../shared/notificationKinds.js";
import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import { guildField, unsetGuildFields, type GuildFieldHolding, type GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { LastErrorInfo, PendingDiscount, PendingUpdate } from "../guild-config/notificationSettingsTypes.js";

export type SubscriptionKind = "updates" | "discounts" | "dlc";
export type SeenHashVersionField = "seenHashVersionUpdates" | "seenHashVersionDiscounts";
type WriteOptions = Record<string, unknown>;

interface SubscriptionFields {
  subscribed: GuildFieldHolding<boolean>;
  channel: GuildFieldHolding<string | null>;
  initializing: GuildFieldHolding<boolean>;
  activation: GuildFieldHolding<string | null>;
  lastError: GuildFieldHolding<LastErrorInfo>;
  baselinedKeys?: GuildFieldHolding<string[]>;
  emptyQueue: () => Partial<GuildSettings>;
  finishedBaseline: () => Partial<GuildSettings>;
  rebaseline: () => Partial<GuildSettings>;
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
  GuildModel: GuildWriteModel,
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
        ...guildField(fields.subscribed, true),
        ...guildField(fields.channel, channelId),
        ...guildField(fields.initializing, true),
        ...guildField(fields.activation, activationId),
        ...fields.emptyQueue()
      },
      $unset: unsetGuildFields(fields.lastError)
    },
    { upsert: true, ...options }
  );
}

export function finishActivation(
  GuildModel: GuildWriteModel,
  kind: SubscriptionKind,
  guildId: string,
  channelId: string,
  activationId: string,
  baselinedKeys: readonly string[] | void,
  options: WriteOptions
): Promise<WriteCounts> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  return GuildModel.updateOne(
    { _id: guildId, ...guildField(fields.subscribed, true), ...guildField(fields.channel, channelId), ...guildField(fields.activation, activationId) },
    {
      $set: {
        ...guildField(fields.initializing, false),
        ...fields.finishedBaseline(),
        ...(fields.baselinedKeys && baselinedKeys ? guildField(fields.baselinedKeys, [...baselinedKeys]) : {})
      },
      $unset: unsetGuildFields(fields.activation, fields.lastError)
    },
    options
  );
}

export function undoActivation(
  GuildModel: GuildWriteModel,
  kind: SubscriptionKind,
  guildId: string,
  failed: { channelId: string; activationId: string; error: unknown },
  previousChannelId: string | null,
  options: WriteOptions
): Promise<WriteCounts> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  return GuildModel.updateOne(
    { _id: guildId, ...guildField(fields.activation, failed.activationId) },
    {
      $set: {
        ...guildField(fields.subscribed, previousChannelId !== null),
        ...guildField(fields.channel, previousChannelId),
        ...guildField(fields.initializing, false),
        ...guildField(fields.lastError, { message: errorMessage(failed.error), channelId: failed.channelId, at: dateNow() })
      },
      $unset: unsetGuildFields(fields.activation)
    },
    options
  );
}

export function resumeActivation(
  GuildModel: GuildWriteModel,
  kind: SubscriptionKind,
  guildId: string,
  activationId: string | null
): Promise<WriteCounts> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  return GuildModel.updateOne(
    { _id: guildId, ...guildField(fields.initializing, true), ...guildField(fields.activation, activationId) },
    { $set: { ...fields.rebaseline(), ...guildField(fields.initializing, false) }, $unset: unsetGuildFields(fields.activation) }
  );
}

export async function stopSubscription(
  GuildModel: GuildWriteModel,
  kind: SubscriptionKind,
  guildId: string,
  options: WriteOptions
): Promise<void> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        ...guildField(fields.subscribed, false),
        ...guildField(fields.channel, null),
        ...guildField(fields.initializing, false),
        ...fields.emptyQueue()
      },
      $unset: unsetGuildFields(fields.activation)
    },
    options
  );
}

export function stopSubscriptionAfterChannelLoss(
  GuildModel: GuildWriteModel,
  kind: SubscriptionKind,
  guildId: string,
  channelId: string,
  message: string,
  options?: WriteOptions
): Promise<WriteCounts> {
  const fields = SUBSCRIPTION_FIELDS[kind];
  return GuildModel.updateOne(
    { _id: guildId, ...guildField(fields.channel, channelId) },
    {
      $set: {
        ...guildField(fields.subscribed, false),
        ...guildField(fields.channel, null),
        ...guildField(fields.initializing, false),
        ...guildField(fields.lastError, { message, channelId, at: dateNow() })
      }
    },
    options
  );
}

export function saveSeenHashVersion(
  GuildModel: GuildWriteModel,
  guildId: string,
  field: SeenHashVersionField,
  version: number,
  options: WriteOptions
): Promise<WriteCounts> {
  return GuildModel.updateOne({ _id: guildId }, { $set: guildField(field, version) }, options);
}

export async function saveBaselinedGames(GuildModel: GuildWriteModel, guildId: string, gameKeys: readonly string[]): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { updatesBaselinedGames: gameKeys } });
}

export async function saveBaselinedStores(GuildModel: GuildWriteModel, guildId: string, stores: readonly string[]): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { discountsBaselinedStores: stores } });
}

export async function saveFirstDlcBaseline(GuildModel: GuildWriteModel, guildId: string, gameKeys: readonly string[]): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { dlcBaselineSeeded: true, dlcBaselinedGames: gameKeys } });
}

export async function saveBaselinedDlcGames(GuildModel: GuildWriteModel, guildId: string, gameKeys: readonly string[]): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { dlcBaselinedGames: gameKeys } });
}

export function saveUpdateQueue(
  GuildModel: GuildWriteModel,
  guildId: string,
  channelId: string,
  queue: UpdateQueueState
): Promise<WriteCounts> {
  return GuildModel.updateOne(subscriptionFilterFor({ kind: "update", guildId, channelId }), { $set: { ...queue } });
}

export function saveDiscountQueue(
  GuildModel: GuildWriteModel,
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
  GuildModel: GuildWriteModel,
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
