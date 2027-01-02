import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import type { CollectionFilter, CollectionProjection } from "../../shared/collectionQueries.js";
import type { InsertOnceWrite } from "../../shared/insertOnceWrite.js";
import type { GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { YouTubeChannelSubscription } from "../guild-config/youtubeSettingsTypes.js";
import type { YouTubeVideo } from "../../sources/youtube/youtubeTypes.js";
import { clearYoutubeErrors, recordYoutubeError, type YoutubeErrorModelLike } from "./youtubeErrorsRepository.js";
import {
  clearChannelErrors, dropEmptyRoutes, dropLostNotificationChannel, dropLostRouteDestination, saveChannelError, saveChannelSuccess
} from "./youtubeGuildConfigRepository.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";
import { tr, type TextPerLanguage } from "../../shared/language/botLanguage.js";



export interface SeenVideoDocument {
  videoId?: string;
}

interface SeenYoutubeModelLike {
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildSeenYoutube", Filter>, projection: CollectionProjection<"guildSeenYoutube">) => { lean: () => PromiseLike<SeenVideoDocument[]> };
  bulkWrite: (operations: InsertOnceWrite<"guildSeenYoutube">[], options?: { ordered?: boolean }) => Promise<object>;
  deleteMany: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildSeenYoutube", Filter>) => Promise<object>;
}

type WithMongoRetry = <T>(
  fn: () => Promise<T>,
  options?: { label?: string; retries?: number }
) => Promise<T>;

export interface YouTubeRepositoryDeps {
  GuildModel: GuildWriteModel;
  GuildSeenYoutubeModel: SeenYoutubeModelLike;
  GuildYoutubeErrorModel: Pick<YoutubeErrorModelLike, "create" | "find" | "deleteMany">;
  withMongoRetry: WithMongoRetry;
  adminAlert: (kind: AdminAlertKind, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string) => Promise<void>;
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

  async function seedSeenVideos(guildId: string, channelId: string, videos: readonly Pick<YouTubeVideo, "videoId">[]): Promise<void> {
    const uniqueIds = Array.from(new Set(videos.map(video => video.videoId).filter(Boolean)));
    if (!uniqueIds.length) return;
    const operations = uniqueIds.map(videoId => ({
      updateOne: {
        filter: { guildId, channelId, videoId },
        update: { $setOnInsert: { guildId, channelId, videoId, seenAt: dateNow() } },
        upsert: true
      }
    }));
    await GuildSeenYoutubeModel.bulkWrite(operations, { ordered: false });
  }

  async function loadSeenVideoIds(guildId: string, channelId: string, videoIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (!videoIds.length) return new Set();
    const docs = await GuildSeenYoutubeModel.find({ guildId, channelId, videoId: { $in: [...videoIds] } }, { videoId: 1 }).lean();
    return new Set(docs.flatMap(doc => doc.videoId ?? []));
  }

  async function removeSeenChannel(guildId: string, channelId: string): Promise<void> {
    await withMongoRetry(
      () => GuildSeenYoutubeModel.deleteMany({ guildId, channelId }),
      { label: "youtube:remove-seen" }
    );
  }

  async function recordChannelSuccess(
    guildId: string,
    channel: YouTubeChannelSubscription,
    newestVideoId: string
  ): Promise<void> {
    await saveChannelSuccess(GuildModel, guildId, channel.channelId, newestVideoId);
  }

  async function recordChannelError(
    guildId: string,
    channel: YouTubeChannelSubscription,
    message: string
  ): Promise<void> {
    await saveChannelError(GuildModel, guildId, channel.channelId, message.slice(0, 500));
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
    await clearChannelErrors(GuildModel, guildId);
    await clearYoutubeErrors(GuildYoutubeErrorModel, guildId);
  }

  async function disableNotificationsForChannelError(
    guildId: string,
    channelId: string,
    message: string
  ): Promise<WriteCounts> {
    const { result, routesRemain } = await dropLostNotificationChannel(GuildModel, guildId, channelId);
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
  ): Promise<WriteCounts> {
    const result = await dropLostRouteDestination(GuildModel, guildId, discordChannelId);
    if (!matchedDocument(result)) return result;
    await recordYoutubeError(GuildYoutubeErrorModel, guildId, {
      channelId: "",
      channelName: tr`Ruta Discord YouTube`,
      message: message.slice(0, 500)
    });
    await dropEmptyRoutes(GuildModel, guildId);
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
    loadSeenVideoIds,
    removeSeenChannel,
    recordChannelSuccess,
    recordChannelError,
    clearErrors,
    disableNotificationsForChannelError,
    removeRouteForChannelError
  };
}
