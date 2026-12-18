import type { NotificationsRuntimeDeps } from "../features/notifications/notificationRuntimeContracts.js";

type UnusedRuntimeKey =
  | "NotificationOutboxModel"
  | "NotificationOutboxSentModel"
  | "NotificationHistoryModel"
  | "NotificationDeadLetterReplayModel"
  | "GuildSeenYoutubeModel"
  | "GuildYoutubeErrorModel"
  | "GuildYoutubeStateModel"
  | "GuildFutureReleaseModel"
  | "httpReq"
  | "safeCheerioLoad"
  | "searchSteamGameByName"
  | "chooseBestSteamMatch"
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
      countDocuments: unused("NotificationOutboxModel.countDocuments")
    },
    NotificationOutboxSentModel: {
      exists: unused("NotificationOutboxSentModel.exists"),
      updateOne: unused("NotificationOutboxSentModel.updateOne")
    },
    NotificationHistoryModel: {
      insertMany: unused("NotificationHistoryModel.insertMany"),
      bulkWrite: unused("NotificationHistoryModel.bulkWrite"),
      find: unused("NotificationHistoryModel.find")
    },
    NotificationDeadLetterReplayModel: {
      create: unused("NotificationDeadLetterReplayModel.create"),
      updateOne: unused("NotificationDeadLetterReplayModel.updateOne"),
      find: unused("NotificationDeadLetterReplayModel.find"),
      deleteMany: unused("NotificationDeadLetterReplayModel.deleteMany")
    },
    GuildSeenYoutubeModel: {
      create: unused("GuildSeenYoutubeModel.create"),
      bulkWrite: unused("GuildSeenYoutubeModel.bulkWrite"),
      deleteOne: unused("GuildSeenYoutubeModel.deleteOne"),
      deleteMany: unused("GuildSeenYoutubeModel.deleteMany")
    },
    GuildYoutubeErrorModel: {
      create: unused("GuildYoutubeErrorModel.create"),
      deleteMany: unused("GuildYoutubeErrorModel.deleteMany"),
      find: unused("GuildYoutubeErrorModel.find")
    },
    GuildYoutubeStateModel: {
      find: unused("GuildYoutubeStateModel.find"),
      updateOne: unused("GuildYoutubeStateModel.updateOne")
    },
    GuildFutureReleaseModel: {
      find: unused("GuildFutureReleaseModel.find")
    },
    httpReq: unused("httpReq"),
    safeCheerioLoad: unused("safeCheerioLoad"),
    searchSteamGameByName: unused("searchSteamGameByName"),
    chooseBestSteamMatch: unused("chooseBestSteamMatch"),
    fetchSteamPriceDetails: unused("fetchSteamPriceDetails"),
    formatPrice: unused("formatPrice"),
    FETCH_CONCURRENCY: 1,
    PRICE_ALERT_REARM_ABSENT_CYCLES: 1
  };
}
