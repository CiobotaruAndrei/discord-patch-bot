import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";

export type MongoModelEnv = Pick<RuntimeEnv,
  | "GUILD_SEEN_DISCOUNT_TTL_DAYS"
  | "GUILD_AUDIT_LOG_TTL_DAYS"
  | "NOTIFICATION_OUTBOX_SENT_TTL_HOURS"
  | "FEEDBACK_REPORT_TTL_DAYS"
>;
