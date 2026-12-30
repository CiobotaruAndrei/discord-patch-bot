import type * as Mongoose from "mongoose";
import { timeNow } from "../../shared/clock.js";

interface GuildAdminRecordSchemasDeps {
  mongoose: typeof Mongoose;
}

export function buildGuildAdminRecordSchemas({ mongoose }: GuildAdminRecordSchemasDeps) {
  const watchlistGameSuggestionSchema = new mongoose.Schema({
    gameName: { type: String, required: true },
    createdBy: { type: String, default: "" },
    createdAt: { type: Date, default: timeNow }
  }, { _id: false });

  const futureReleaseGameSchema = new mongoose.Schema({
    gameName: { type: String, required: true },
    addedBy: { type: String, default: "" },
    addedAt: { type: Date, default: timeNow },
    releaseDate: { type: String, default: "" },
    manualReleaseDate: { type: String, default: "" },
    preorderPrice: { type: String, default: "" },
    sourceAppId: { type: String, default: "" },
    baselineDone: { type: Boolean, default: false },
    notifiedThresholdDays: { type: [Number], default: [] },
    preorderSeen: { type: Boolean, default: false },
    observedPreorderPrice: { type: String, default: null },
    stateRevision: { type: Number, default: 0 },
    lastCheckedAt: { type: Date, default: null }
  }, { _id: false });

  const adminCommandAccessSchema = new mongoose.Schema({
    mode: { type: String, enum: ["role", "role-or-higher"], required: true },
    roleId: { type: String, required: true },
    updatedBy: { type: String, default: "" },
    updatedAt: { type: Date, default: timeNow }
  }, { _id: false });

  return {
    watchlistGameSuggestionSchema,
    futureReleaseGameSchema,
    adminCommandAccessSchema
  };
}
