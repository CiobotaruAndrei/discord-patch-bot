import type * as Mongoose from "mongoose";
import { dateNow } from "../../shared/clock.js";

interface GuildFutureReleaseSchemasDeps<Game extends Mongoose.Schema> {
  mongoose: typeof Mongoose;
  futureReleaseGameSchema: Game;
}

const FUTURE_RELEASE_STATE_SCHEMA_VERSION = 1;

export function buildGuildFutureReleaseSchemas<Game extends Mongoose.Schema>({ mongoose, futureReleaseGameSchema }: GuildFutureReleaseSchemasDeps<Game>) {
  const guildFutureReleaseStateSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    schemaVersion: { type: Number, default: FUTURE_RELEASE_STATE_SCHEMA_VERSION },
    futureReleaseGames: { type: [futureReleaseGameSchema], default: [] },
    futureReleaseSubscribed: { type: Boolean, default: false },
    futureReleaseChannelId: { type: String, default: null },
    futureReleaseInitializing: { type: Boolean, default: false },
    futureReleaseActivationId: { type: String, default: null },
    futureReleaseLastError: {
      message: { type: String, default: "" },
      channelId: { type: String, default: null },
      at: { type: Date, default: null }
    }
  }, { versionKey: false, timestamps: { currentTime: dateNow }, minimize: false });

  guildFutureReleaseStateSchema.index({ futureReleaseSubscribed: 1, futureReleaseChannelId: 1 }, { background: true });

  return { guildFutureReleaseStateSchema };
}
