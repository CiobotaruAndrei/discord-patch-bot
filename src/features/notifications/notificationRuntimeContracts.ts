"use strict";

import type { PriceValue } from "../../types.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { SeenRepositoryDeps } from "./seenRepository.js";
import type { UpdateNotificationServiceDeps } from "./updateNotificationService.js";
import type { DiscountNotificationServiceDeps } from "./discountNotificationService.js";
import type { OutboxRuntimeDeps } from "./notificationOutbox.js";
import type { HistoryRepositoryDeps } from "./historyRepository.js";
import type { DeadLetterReplayRepositoryDeps } from "./deadLetterReplayRepository.js";
import type { SourceRegistryApi } from "../../sources/sourceRegistry.js";
import type { YouTubeRepositoryDeps } from "../youtube/youtubeRepository.js";
import type { ReportRollbackFailure } from "./rollbackReporter.js";
import type { FutureReleaseStateModel } from "./futureReleaseStateReader.js";
import type { FutureReleaseGuildDoc } from "./futureReleaseNotificationService.js";
import type { YoutubeSliceReaderModel } from "../youtube/youtubeStateReader.js";

export type GeneratedUpdateDeps =
  | "resolveOutboundChannel"
  | "claimSeenUpdate"
  | "rollbackSeenUpdate"
  | "seedSeenUpdates"
  | "setSeenHashVersion"
  | "disableUpdatesForChannelError"
  | "isPermanentDiscordError"
  | "transientErrorMessage";

export type GeneratedDiscountDeps =
  | "resolveOutboundChannel"
  | "claimSeenDiscount"
  | "rollbackSeenDiscount"
  | "loadSeenDiscountHashes"
  | "seedSeenDiscounts"
  | "setSeenHashVersion"
  | "disableDiscountsForChannelError"
  | "rollbackTriggeredAlert"
  | "isPermanentDiscordError"
  | "transientErrorMessage"
  | "processGuildPriceAlerts";

export type NotificationsRuntimeDeps = SeenRepositoryDeps
  & Omit<UpdateNotificationServiceDeps, GeneratedUpdateDeps>
  & Omit<DiscountNotificationServiceDeps, GeneratedDiscountDeps>
  & {
    env: RuntimeEnv;
    GuildModel: {
      countDocuments(filter: Record<string, unknown>): Promise<number>;
      exists(filter: Record<string, unknown>): PromiseLike<unknown>;
      find(filter: Record<string, unknown>): { lean(): Promise<FutureReleaseGuildDoc[]> };
      updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown> | Array<Record<string, unknown>>,
        options?: Record<string, unknown>
      ): Promise<{ matchedCount?: number; modifiedCount?: number }>;
    };
    canSendEmbeds(channel: unknown, botId: string): boolean;
    formatPrice(value: PriceValue, currencyCode?: string | null): string;
    saveFetchSnapshot?: (id: string, payload: unknown) => Promise<void>;
    NotificationOutboxModel: OutboxRuntimeDeps["NotificationOutboxModel"];
    NotificationOutboxSentModel: OutboxRuntimeDeps["NotificationOutboxSentModel"];
    NotificationHistoryModel: HistoryRepositoryDeps["NotificationHistoryModel"];
    NotificationDeadLetterReplayModel: DeadLetterReplayRepositoryDeps["NotificationDeadLetterReplayModel"];
    GuildSeenYoutubeModel: YouTubeRepositoryDeps["GuildSeenYoutubeModel"];
    GuildFutureReleaseModel: FutureReleaseStateModel;
    GuildYoutubeStateModel: YoutubeSliceReaderModel;
    GuildYoutubeErrorModel: YouTubeRepositoryDeps["GuildYoutubeErrorModel"];
    GuildDeadLetterModel: UpdateNotificationServiceDeps["GuildDeadLetterModel"];
    httpReq: SourceRegistryApi["httpReq"];
    safeCheerioLoad: SourceRegistryApi["safeCheerioLoad"];
    searchSteamGameByName: SourceRegistryApi["searchSteamGameByName"];
    chooseBestSteamMatch: SourceRegistryApi["chooseBestSteamMatch"];
    fetchSteamPriceDetails: SourceRegistryApi["fetchSteamPriceDetails"];
    FETCH_CONCURRENCY: number;
    PRICE_ALERT_REARM_ABSENT_CYCLES: number;
    adminAlert?: (kind: string, title: string, body: unknown, guildId?: string, subject?: string) => Promise<unknown>;
  };

export function createReportRollbackFailure(deps: Pick<NotificationsRuntimeDeps, "GuildDeadLetterModel" | "logger" | "adminAlert">): ReportRollbackFailure {
  return async (context, error) => {
    const message = error instanceof Error ? error.message : String(error);
    await deps.GuildDeadLetterModel.insertMany([{
      guildId: context.guildId,
      kind: context.kind,
      itemId: context.itemId,
      title: "Rollback reconciliation required",
      reason: message,
      attempts: 1,
      failedAt: new Date()
    }], { ordered: false }).catch(persistError => {
      deps.logger("WARN", "ROLLBACK", `Persistarea reconcilierii rollback a esuat pentru ${context.kind}/${context.itemId}`, persistError);
    });
    await deps.adminAlert?.(
      `rollback-failed:${context.kind}`,
      "Rollback deduplicare esuat",
      `${context.kind} ${context.itemId} (guild ${context.guildId}): ${message}`,
      context.guildId
    )?.catch(() => undefined);
  };
}
