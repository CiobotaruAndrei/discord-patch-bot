import type * as Mongoose from "mongoose";
import { dateNow } from "../../shared/clock.js";

interface GuildYoutubeStateSchemasDeps<Channel extends Mongoose.Schema, Route extends Mongoose.Schema> {
  mongoose: typeof Mongoose;
  youtubeChannelSchema: Channel;
  youtubeChannelRouteSchema: Route;
}

const YOUTUBE_STATE_SCHEMA_VERSION = 1;

export function buildGuildYoutubeStateSchemas<Channel extends Mongoose.Schema, Route extends Mongoose.Schema>({
  mongoose,
  youtubeChannelSchema,
  youtubeChannelRouteSchema
}: GuildYoutubeStateSchemasDeps<Channel, Route>) {
  const guildYoutubeStateSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    schemaVersion: { type: Number, default: YOUTUBE_STATE_SCHEMA_VERSION },
    youtubeChannels: { type: [youtubeChannelSchema], default: [] },
    youtubeNotificationChannelId: { type: String, default: null },
    youtubeNotificationsEnabled: { type: Boolean, default: false },
    youtubeHasActivated: { type: Boolean, default: false },
    youtubeFilters: {
      excludeShorts: { type: Boolean, default: true },
      excludeLives: { type: Boolean, default: true },
      excludePremieres: { type: Boolean, default: true },
      minDurationSeconds: { type: Number, default: 0, min: 0, max: 86400 }
    },
    youtubeMessageTemplate: { type: String, default: null, maxlength: 1000 },
    youtubeChannelRoutes: { type: [youtubeChannelRouteSchema], default: [] },
    youtubeTitleIncludeWords: { type: [String], default: [] }
  }, { versionKey: false, timestamps: { currentTime: dateNow }, minimize: false });

  guildYoutubeStateSchema.index(
    { youtubeNotificationsEnabled: 1, youtubeNotificationChannelId: 1 },
    { background: true }
  );

  return { guildYoutubeStateSchema };
}
