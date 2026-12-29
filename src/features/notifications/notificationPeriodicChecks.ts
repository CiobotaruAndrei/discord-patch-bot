import type { PeriodicCheck } from "../notification-delivery/periodicCheck.js";
import type { NotificationRuntime } from "./index.js";

type NotificationChecks = Pick<NotificationRuntime,
  "checkForUpdates" | "checkForDiscounts" | "checkForDlcs" | "checkForFutureReleases" | "checkForDailyDigests" | "checkForYouTube">;

export function notificationPeriodicChecks(notifications: NotificationChecks): PeriodicCheck[] {
  return [
    { label: "checkForUpdates", queues: "fills", run: ({ client, games, shouldAbort }) => notifications.checkForUpdates(client, games, shouldAbort) },
    { label: "checkForDiscounts", queues: "fills", skippedWhenBehind: true, run: ({ client, shouldAbort }) => notifications.checkForDiscounts(client, shouldAbort) },
    { label: "checkForDlcs", run: ({ client, games, shouldAbort }) => notifications.checkForDlcs(client, games, shouldAbort) },
    { label: "checkForFutureReleases", run: ({ client, shouldAbort }) => notifications.checkForFutureReleases(client, shouldAbort) },
    { label: "checkForDailyDigests", queues: "reads", run: ({ client, games, shouldAbort }) => notifications.checkForDailyDigests(client, games, shouldAbort) },
    { label: "checkForYouTube", run: ({ client, shouldAbort }) => notifications.checkForYouTube(client, shouldAbort) }
  ];
}
