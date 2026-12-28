import { isDuplicateKeyError } from "../../shared/errors.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { YouTubeChannelSubscription, YouTubeVideo } from "./youtubeTypes.js";
import { clearYoutubeErrors, recordYoutubeError, type YoutubeErrorModelLike } from "./youtubeErrorsRepository.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";
import { tr, type TextPerLanguage } from "../../shared/language/botLanguage.js";

interface MongoWriteResult extends WriteCounts {
  upsertedCount?: number;
}

interface GuildModelLike {
  updateOne(filter: object, update: object, options?: object): Promise<MongoWriteResult>;
}

interface SeenYoutubeModelLike {
  create(doc: object): Promise<object>;
  bulkWrite(operations: object[], options?: object): Promise<object>;
  deleteOne(filter: object): Promise<object>;
  deleteMany(filter: object): Promise<object>;
}

type WithMongoRetry = <T>(
  fn: () => Promise<T>,
  options?: { label?: string; retries?: number }
) => Promise<T>;

export interface YouTubeRepositoryDeps {
  GuildModel: GuildModelLike;
  GuildSeenYoutubeModel: SeenYoutubeModelLike;
  GuildYoutubeErrorModel: Pick<YoutubeErrorModelLike, "create" | "find" | "deleteMany">;
  withMongoRetry: WithMongoRetry;
  adminAlert(kind: string, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string): Promise<void>;
  logger: LoggerFunction;
}

export function createYouTubeRepository(deps: YouTubeRepositoryDeps) {
  const {
    GuildModel,
    GuildSeenYoutubeModel,
    GuildYoutubeErrorModel,
    withMongoRetry,
    adminAlert,
    logger
  } = deps;

  async function seedSeenVideos(guildId: string, channelId: string, videos: YouTubeVideo[]): Promise<void> {
    const uniqueIds = Array.from(new Set(videos.map(video => video.videoId).filter(Boolean)));
    if (!uniqueIds.length) return;
    const operations = uniqueIds.map(videoId => ({
      updateOne: {
        filter: { guildId, channelId, videoId },
        update: { $setOnInsert: { guildId, channelId, videoId, seenAt: new Date() } },
        upsert: true
      }
    }));
    await withMongoRetry(
      () => GuildSeenYoutubeModel.bulkWrite(operations, { ordered: false }),
      { label: "youtube:seed-seen", retries: 1 }
    );
  }

  async function claimVideo(guildId: string, channelId: string, videoId: string): Promise<boolean> {
    try {
      await withMongoRetry(
        () => GuildSeenYoutubeModel.create({ guildId, channelId, videoId, seenAt: new Date() }),
        { label: "youtube:claim", retries: 1 }
      );
      return true;
    } catch (error) {
      if (isDuplicateKeyError(error)) return false;
      throw error;
    }
  }

  async function rollbackVideo(guildId: string, channelId: string, videoId: string): Promise<void> {
    await withMongoRetry(
      () => GuildSeenYoutubeModel.deleteOne({ guildId, channelId, videoId }),
      { label: "youtube:rollback", retries: 1 }
    );
  }

  async function removeSeenChannel(guildId: string, channelId: string): Promise<void> {
    await withMongoRetry(
      () => GuildSeenYoutubeModel.deleteMany({ guildId, channelId }),
      { label: "youtube:remove-seen", retries: 1 }
    );
  }

  async function recordChannelSuccess(
    guildId: string,
    channel: YouTubeChannelSubscription,
    newestVideoId: string
  ): Promise<void> {
    await GuildModel.updateOne(
      { _id: guildId },
      {
        $set: {
          "youtubeChannels.$[channel].lastCheckedAt": new Date(),
          "youtubeChannels.$[channel].lastVideoId": newestVideoId,
          "youtubeChannels.$[channel].lastError": { message: "", channelId: null, at: null }
        }
      },
      { arrayFilters: [{ "channel.channelId": channel.channelId }] }
    );
  }

  async function recordChannelError(
    guildId: string,
    channel: YouTubeChannelSubscription,
    message: string
  ): Promise<void> {
    const at = new Date();
    await GuildModel.updateOne(
      { _id: guildId },
      {
        $set: {
          "youtubeChannels.$[channel].lastCheckedAt": at,
          "youtubeChannels.$[channel].lastError": {
            message: message.slice(0, 500),
            channelId: channel.channelId,
            at
          }
        }
      },
      { arrayFilters: [{ "channel.channelId": channel.channelId }] }
    );
    await recordYoutubeError(GuildYoutubeErrorModel, guildId, {
      channelId: channel.channelId,
      channelName: channel.channelName,
      message: message.slice(0, 500)
    });
    adminAlert(
      "youtube:source",
      () => tr`Eroare YouTube: ${channel.channelName}`,
      message,
      guildId,
      channel.channelId
    ).catch(error => logger("WARN", "YOUTUBE", "Alerta administrativa YouTube a esuat", error));
  }

  async function clearErrors(guildId: string): Promise<void> {
    await GuildModel.updateOne(
      { _id: guildId },
      {
        $set: {
          "youtubeChannels.$[].lastError": { message: "", channelId: null, at: null }
        }
      }
    );
    await clearYoutubeErrors(GuildYoutubeErrorModel, guildId);
  }

  async function disableNotificationsForChannelError(
    guildId: string,
    channelId: string,
    message: string
  ): Promise<MongoWriteResult> {
    const onlyMainChannelLost = await GuildModel.updateOne(
      {
        _id: guildId,
        youtubeNotificationChannelId: channelId,
        youtubeChannelRoutes: { $elemMatch: { "discordChannelIds.0": { $exists: true } } }
      },
      { $set: { youtubeNotificationChannelId: null } }
    );
    const routesRemain = matchedDocument(onlyMainChannelLost);
    const result = routesRemain
      ? onlyMainChannelLost
      : await GuildModel.updateOne(
        { _id: guildId, youtubeNotificationChannelId: channelId },
        { $set: { youtubeNotificationsEnabled: false, youtubeNotificationChannelId: null } }
      );
    if (matchedDocument(result)) {
      await recordYoutubeError(GuildYoutubeErrorModel, guildId, {
        channelId: "",
        channelName: tr`Canal Discord notificari`,
        message: message.slice(0, 500)
      });
      adminAlert(
        "discord:youtube-channel",
        routesRemain
          ? "Canalul principal YouTube a fost scos; raman active doar rutele speciale"
          : "Notificarile YouTube au fost oprite",
        message,
        guildId,
        channelId
      ).catch(error => logger("WARN", "YOUTUBE", "Alerta de canal YouTube a esuat", error));
    }
    return result;
  }

  async function removeRouteForChannelError(
    guildId: string,
    discordChannelId: string,
    message: string
  ): Promise<MongoWriteResult> {
    const result = await GuildModel.updateOne(
      { _id: guildId, "youtubeChannelRoutes.discordChannelIds": discordChannelId },
      {
        $pull: {
          "youtubeChannelRoutes.$[].discordChannelIds": discordChannelId
        }
      }
    );
    if (!matchedDocument(result)) return result;
    await recordYoutubeError(GuildYoutubeErrorModel, guildId, {
      channelId: "",
      channelName: tr`Ruta Discord YouTube`,
      message: message.slice(0, 500)
    });
    await GuildModel.updateOne(
      { _id: guildId },
      { $pull: { youtubeChannelRoutes: { discordChannelIds: { $size: 0 } } } }
    );
    adminAlert(
      "discord:youtube-route",
      "O ruta YouTube invalida a fost eliminata",
      message,
      guildId,
      discordChannelId
    ).catch(error => logger("WARN", "YOUTUBE", "Alerta de ruta YouTube a esuat", error));
    return result;
  }

  return {
    seedSeenVideos,
    claimVideo,
    rollbackVideo,
    removeSeenChannel,
    recordChannelSuccess,
    recordChannelError,
    clearErrors,
    disableNotificationsForChannelError,
    removeRouteForChannelError
  };
}
