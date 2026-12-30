import type * as Mongoose from "mongoose";
import { timeNow } from "../../shared/clock.js";
import type { MongoModelEnv } from "./mongoModelEnv.js";
import { OUTBOX_KINDS } from "../../shared/notificationKinds.js";

interface OutboxSchemasDeps {
  mongoose: typeof Mongoose;
  ONE_DAY_MS: number;
  env: MongoModelEnv;
}

export function buildOutboxSchemas({ mongoose, ONE_DAY_MS, env }: OutboxSchemasDeps) {
  const notificationOutboxSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    channelId: { type: String, required: true },
    kind: { type: String, enum: [...OUTBOX_KINDS], required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    attempts: { type: Number, default: 0 },
    deliveries: { type: Number, default: 0 },
    availableAt: { type: Date, default: timeNow },
    lockedUntil: { type: Date, default: null },
    lockedBy: { type: String, default: null },
    leaseVersion: { type: Number, default: 0 },
    dedupeKey: { type: String },
    itemKey: { type: String },
    announces: { type: [String], default: undefined },
    manual: { type: Boolean, default: false },
    deliveryAcceptedAt: { type: Date, default: null },
    status: { type: String, enum: ["queued", "leased", "delivered-pending", "delivered", "dead-lettered", "dropped"], default: "queued" },
    statusChangedAt: { type: Date, default: timeNow },
    createdAt: { type: Date, default: timeNow }
  }, { minimize: false });
  notificationOutboxSchema.index({ availableAt: 1, lockedUntil: 1 }, { background: true });
  notificationOutboxSchema.index({ status: 1, availableAt: 1 }, { background: true });
  notificationOutboxSchema.index({ guildId: 1, status: 1 }, { background: true });
  notificationOutboxSchema.index(
    { createdAt: 1 },
    {
      background: true,
      expireAfterSeconds: 7 * ONE_DAY_MS / 1000,
      partialFilterExpression: { status: { $in: ["queued", "leased"] } }
    }
  );
  notificationOutboxSchema.index(
    { statusChangedAt: 1 },
    {
      background: true,
      expireAfterSeconds: env.NOTIFICATION_OUTBOX_SENT_TTL_HOURS * 3600,
      partialFilterExpression: { status: { $in: ["delivered", "dead-lettered", "dropped"] } }
    }
  );
  notificationOutboxSchema.index(
    { dedupeKey: 1 },
    {
      unique: true,
      background: true,
      partialFilterExpression: {
        dedupeKey: { $gt: "" },
        status: { $in: ["queued", "leased", "delivered-pending", "delivered"] }
      }
    }
  );

  notificationOutboxSchema.index(
    { announces: 1 },
    { unique: true, background: true, partialFilterExpression: { announces: { $exists: true } } }
  );

  const OUTBOX_SENT_TTL_HOURS = env.NOTIFICATION_OUTBOX_SENT_TTL_HOURS;
  const notificationOutboxSentSchema = new mongoose.Schema({
    dedupeKey: { type: String, required: true, unique: true },
    sentAt: { type: Date, default: timeNow, expires: OUTBOX_SENT_TTL_HOURS * 3600 }
  }, { minimize: false });

  return {
    notificationOutboxSchema,
    notificationOutboxSentSchema
  };
}
