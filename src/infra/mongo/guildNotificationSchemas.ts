import type * as Mongoose from "mongoose";
import { timeNow } from "../../shared/clock.js";
import type { CurrencyRegistry } from "../../shared/currencyTypes.js";

interface GuildNotificationSchemasDeps {
  mongoose: typeof Mongoose;
  SUPPORTED_CURRENCIES: CurrencyRegistry;
}

export function buildGuildNotificationSchemas({ mongoose, SUPPORTED_CURRENCIES }: GuildNotificationSchemasDeps) {
  const pendingUpdateSchema = new mongoose.Schema({
    id: { type: String, required: true },
    title: { type: String, default: "" },
    link: { type: String, default: "" },
    excerpt: { type: String, default: "" },
    thumbnail: { type: String, default: null },
    image: { type: String, default: null },
    timestamp: { type: String, default: "" },
    aliasIds: { type: [String], default: undefined },
    createdAt: { type: Date, default: timeNow },
    heldForDigestAt: Date,
    attempts: { type: Number, default: 0 }
  }, { _id: false });

  const pendingDiscountSchema = new mongoose.Schema({
    hash: { type: String, required: true },
    snapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    lastSeenAt: { type: Date, default: timeNow },
    attempts: { type: Number, default: 0 }
  }, { _id: false });

  const priceAlertSchema = new mongoose.Schema({
    gameKey: { type: String, required: true },
    gameName: { type: String, required: true },
    appId: { type: String, default: "" },
    aliases: { type: [String], default: [] },
    threshold: { type: Number, required: true, min: 0.01, max: 10000 },
    currency: { type: String, enum: Object.keys(SUPPORTED_CURRENCIES), required: true },
    armedAt: { type: Date, default: null },
    triggeredAt: { type: Date, default: null },
    triggeredStore: { type: String, default: null },
    lastObservedPrice: { type: Number, default: null },
    lastObservedAt: { type: Date, default: null },
    absentCycles: { type: Number, default: 0 }
  }, { _id: false });

  return { pendingUpdateSchema, pendingDiscountSchema,  priceAlertSchema };
}
