import type * as Mongoose from "mongoose";
import { timeNow } from "../../shared/clock.js";
import type { MongoModelEnv } from "./mongoModelEnv.js";

interface AuditLogSchemasDeps {
  mongoose: typeof Mongoose;
  ONE_DAY_MS: number;
  env: MongoModelEnv;
}

export function buildAuditLogSchemas({ mongoose, ONE_DAY_MS, env }: AuditLogSchemasDeps) {
  const GUILD_AUDIT_LOG_TTL_DAYS = env.GUILD_AUDIT_LOG_TTL_DAYS;
  const guildAuditLogSchema = new mongoose.Schema({
    operationId: { type: String, default: undefined },
    guildId: { type: String, required: true },
    kind: { type: String, enum: ["bot", "server"], required: true },
    userId: { type: String, default: "" },
    actorId: { type: String, default: "" },
    targetId: { type: String, default: "" },
    command: { type: String, default: "" },
    action: { type: String, default: "" },
    result: { type: String, default: "" },
    details: { type: String, default: "" },
    at: { type: Date, default: timeNow, expires: GUILD_AUDIT_LOG_TTL_DAYS * ONE_DAY_MS / 1000 }
  }, { minimize: false });
  guildAuditLogSchema.index({ guildId: 1, kind: 1, at: -1 }, { background: true });
  guildAuditLogSchema.index(
    { operationId: 1 },
    { unique: true, partialFilterExpression: { operationId: { $type: "string" } }, background: true }
  );

  return { guildAuditLogSchema };
}
