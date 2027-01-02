import type * as Mongoose from "mongoose";
import { dateNow } from "../../shared/clock.js";

interface GuildSecuritySchemasDeps<Observation extends Mongoose.Schema, Locked extends Mongoose.Schema> {
  mongoose: typeof Mongoose;
  botObservationSchema: Observation;
  lockedChannelPermissionSchema: Locked;
}

const SECURITY_STATE_SCHEMA_VERSION = 1;


export function buildGuildSecuritySchemas<Observation extends Mongoose.Schema, Locked extends Mongoose.Schema>({
  mongoose,
  botObservationSchema,
  lockedChannelPermissionSchema
}: GuildSecuritySchemasDeps<Observation, Locked>) {
  const guildSecurityStateSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    schemaVersion: { type: Number, default: SECURITY_STATE_SCHEMA_VERSION },
    newAccountAlertChannelId: { type: String, default: null },
    newAccountAlertsEnabled: { type: Boolean, default: false },
    threatAlertChannelId: { type: String, default: null },
    threatProtectionEnabled: { type: Boolean, default: false },
    permissionRequestChannelId: { type: String, default: null },
    moderationGuardEnabled: { type: Boolean, default: false },
    antiRaidAlertChannelId: { type: String, default: null },
    antiRaidEnabled: { type: Boolean, default: false },
    antiRaidDryRunEnabled: { type: Boolean, default: false },
    antiRaidThresholds: { type: Object, default: null },
    antiRaidTrustedBotIds: { type: [String], default: [] },
    adAlertChannelId: { type: String, default: null },
    adProtectionEnabled: { type: Boolean, default: false },
    warningChannelId: { type: String, default: null },
    botObservations: { type: [botObservationSchema], default: [] },
    lockedChannelIds: { type: [String], default: [] },
    lockedChannelPermissions: { type: [lockedChannelPermissionSchema], default: [] }
  }, { versionKey: false, timestamps: { currentTime: dateNow }, minimize: false });

  guildSecurityStateSchema.index({ threatProtectionEnabled: 1, threatAlertChannelId: 1 }, { background: true });
  guildSecurityStateSchema.index({ newAccountAlertsEnabled: 1, newAccountAlertChannelId: 1 }, { background: true });

  return { guildSecurityStateSchema };
}
