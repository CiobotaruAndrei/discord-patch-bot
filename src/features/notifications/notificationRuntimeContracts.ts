import type { DailyDigestRuntimeDeps } from "../daily-digest/dailyDigestRuntime.js";
import type { DiscountNotificationRuntimeDeps } from "../discount-notifications/discountNotificationRuntime.js";
import type { DlcNotificationRuntimeDeps } from "../dlc/dlcNotificationRuntime.js";
import type { FutureReleaseNotificationRuntimeDeps } from "../future-release/futureReleaseNotificationRuntime.js";
import type { OutboxServicesDeps } from "../notification-outbox/outboxRuntimeFactory.js";
import type { PersonalPriceAlertModelLike } from "../personal-alerts/personalPriceAlertRepository.js";
import type { PriceAlertRuntimeDeps } from "../price-alerts/priceAlertRuntime.js";
import type { SeenRepositoryDeps } from "../seen-items/seenRepository.js";
import type { UpdateNotificationRuntimeDeps } from "../update-notifications/updateNotificationRuntime.js";
import type { YouTubeNotificationRuntimeDeps } from "../youtube/youtubeNotificationRuntime.js";

export type NotificationsRuntimeDeps = OutboxServicesDeps
  & { PersonalPriceAlertModel: PersonalPriceAlertModelLike }
  & SeenRepositoryDeps
  & UpdateNotificationRuntimeDeps
  & DiscountNotificationRuntimeDeps
  & PriceAlertRuntimeDeps
  & DlcNotificationRuntimeDeps
  & DailyDigestRuntimeDeps
  & FutureReleaseNotificationRuntimeDeps
  & YouTubeNotificationRuntimeDeps;
