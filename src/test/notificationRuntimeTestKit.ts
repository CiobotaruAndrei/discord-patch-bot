import type { NotificationsRuntimeDeps } from "../features/notifications/notificationRuntimeContracts.js";

type UnusedRuntimeKey =
  | "NotificationOutboxModel"
  | "NotificationOutboxSentModel"
  | "GuildSeenYoutubeModel"
  | "GuildYoutubeErrorModel"
  | "GuildYoutubeStateModel"
  | "GuildFutureReleaseModel"
  | "fetchGameDlcs"
  | "fetchYouTubeFeed"
  | "fetchYouTubeVideoMetadata"
  | "findSteamGame"
  | "fetchSteamPriceDetails"
  | "formatPrice"
  | "FETCH_CONCURRENCY"
  | "PRICE_ALERT_REARM_ABSENT_CYCLES";

function unused(port: string): () => never {
  return () => {
    throw new Error(`${port} nu face parte din fluxul testat`);
  };
}

export function unusedNotificationPorts(): Pick<NotificationsRuntimeDeps, UnusedRuntimeKey> {
  return {
    NotificationOutboxModel: {
      create: unused("NotificationOutboxModel.create"),
      find: unused("NotificationOutboxModel.find"),
      findOneAndUpdate: unused("NotificationOutboxModel.findOneAndUpdate"),
      deleteOne: unused("NotificationOutboxModel.deleteOne"),
      updateOne: unused("NotificationOutboxModel.updateOne"),
      countDocuments: unused("NotificationOutboxModel.countDocuments"),
      distinct: unused("NotificationOutboxModel.distinct")
    },
    NotificationOutboxSentModel: {
      exists: unused("NotificationOutboxSentModel.exists"),
      updateOne: unused("NotificationOutboxSentModel.updateOne")
    },
    GuildSeenYoutubeModel: {
      bulkWrite: unused("GuildSeenYoutubeModel.bulkWrite"),
      deleteMany: unused("GuildSeenYoutubeModel.deleteMany"),
      find: unused("GuildSeenYoutubeModel.find")
    },
    GuildYoutubeErrorModel: {
      create: unused("GuildYoutubeErrorModel.create"),
      deleteMany: unused("GuildYoutubeErrorModel.deleteMany"),
      find: unused("GuildYoutubeErrorModel.find")
    },
    GuildYoutubeStateModel: {
      find: unused("GuildYoutubeStateModel.find")
    },
    GuildFutureReleaseModel: {
      find: unused("GuildFutureReleaseModel.find")
    },
    fetchGameDlcs: unused("fetchGameDlcs"),
    fetchYouTubeFeed: unused("fetchYouTubeFeed"),
    fetchYouTubeVideoMetadata: unused("fetchYouTubeVideoMetadata"),
    findSteamGame: unused("findSteamGame"),
    fetchSteamPriceDetails: unused("fetchSteamPriceDetails"),
    formatPrice: unused("formatPrice"),
    FETCH_CONCURRENCY: 1,
    PRICE_ALERT_REARM_ABSENT_CYCLES: 1
  };
}
