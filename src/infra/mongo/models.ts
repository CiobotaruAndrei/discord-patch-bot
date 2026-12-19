"use strict";

import type * as Mongoose from "mongoose";
import type { CurrencyCode, CurrencyRegistry } from "../../types.js";
import type { MongoModelEnv } from "./mongoModelEnv.js";
import { buildGuildNotificationSchemas } from "./guildNotificationSchemas.js";
import { buildGuildModerationSchemas } from "./guildModerationSchemas.js";
import { buildGuildSecuritySchemas } from "./guildSecuritySchemas.js";
import { buildGuildFutureReleaseSchemas } from "./guildFutureReleaseSchemas.js";
import { buildGuildYoutubeStateSchemas } from "./guildYoutubeStateSchemas.js";
import { buildGuildYoutubeSchemas } from "./guildYoutubeSchemas.js";
import { buildGuildAdminRecordSchemas } from "./guildAdminRecordSchemas.js";
import { buildOperationalSchemas } from "./operationalSchemas.js";
import { buildSeenSchemas } from "./seenSchemas.js";
import { buildOutboxSchemas } from "./outboxSchemas.js";
import { buildAuditLogSchemas } from "./auditLogSchemas.js";
import { buildConfigBackupSchemas } from "./configBackupSchemas.js";
import { buildSuggestedCommandSchemas } from "./suggestedCommandSchemas.js";
import { buildYoutubeErrorLogSchemas } from "./youtubeErrorLogSchemas.js";
import { buildDeadLetterLogSchemas } from "./deadLetterLogSchemas.js";
import type { GuildSettingsEventBus } from "./guildSettingsEventBus.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";

export function guildChangePublisher(bus: GuildSettingsEventBus) {
  return function publishChangedGuild(this: { getFilter(): { _id?: unknown } }): void {
    const guildId = this.getFilter()._id;
    if (typeof guildId === "string") {
      bus.publish(guildId);
      return;
    }
    for (const entry of listOf(recordOf(guildId).$in)) {
      if (typeof entry === "string") bus.publish(entry);
    }
  };
}


export interface MongoModelsContext {
  mongoose: typeof Mongoose;
  SUPPORTED_CURRENCIES: CurrencyRegistry;
  DEFAULT_CURRENCY: CurrencyCode;
  ONE_DAY_MS: number;
  env: MongoModelEnv;
  guildSettingsBus: GuildSettingsEventBus;
  [key: string]: unknown;
}

function buildMongoModelsFrom(context: MongoModelsContext) {
  const { mongoose, SUPPORTED_CURRENCIES, DEFAULT_CURRENCY, ONE_DAY_MS, env } = context;

  const {
    pendingUpdateSchema,
    pendingDiscountSchema,
    priceAlertSchema
  } = buildGuildNotificationSchemas({ mongoose, SUPPORTED_CURRENCIES });
  const { moderationRecordSchema, warningRecordSchema, lockedChannelPermissionSchema, botObservationSchema, guildModerationStateSchema } = buildGuildModerationSchemas({ mongoose });
  const {
    youtubeChannelSchema,
    youtubeChannelRouteSchema
  } = buildGuildYoutubeSchemas({ mongoose });
  const {
    watchlistGameSuggestionSchema,
    futureReleaseGameSchema,
    adminCommandAccessSchema
  } = buildGuildAdminRecordSchemas({ mongoose });

  const guildSchema = new mongoose.Schema({
    _id: String,
    subscribed: { type: Boolean, default: false },
    notificationChannelId: { type: String, default: null },
    pendingUpdates: { type: Map, of: [pendingUpdateSchema], default: {} },
    discountsSubscribed: { type: Boolean, default: false },
    discountChannelId: { type: String, default: null },
    pendingDiscounts: { type: [pendingDiscountSchema], default: [] },
    minDiscountPercent: { type: Number, default: 70 },
    includeFreeGames: { type: Boolean, default: true },
    includePaidDiscounts: { type: Boolean, default: true },
    notificationMode: { type: String, enum: ["compact", "detailed"], default: "detailed" },
    updateMessageTemplate: { type: String, default: null, maxlength: 500 },
    discountMessageTemplate: { type: String, default: null, maxlength: 500 },
    currency: { type: String, enum: Object.keys(SUPPORTED_CURRENCIES), default: DEFAULT_CURRENCY },
    outboxRecoveryVerify: { type: Boolean, default: false },
    lastProcessedGameKey: { type: String, default: null },
    seenHashVersionUpdates: { type: Number, default: 0 },
    seenHashVersionDiscounts: { type: Number, default: 0 },

    updatesInitializing: { type: Boolean, default: false },
    updatesActivationId: { type: String, default: null },
    updatesLastError: {
      message: { type: String, default: "" },
      channelId: { type: String, default: null },
      at: { type: Date, default: null }
    },
    discountsInitializing: { type: Boolean, default: false },
    discountsActivationId: { type: String, default: null },
    discountsLastError: {
      message: { type: String, default: "" },
      channelId: { type: String, default: null },
      at: { type: Date, default: null }
    },

    enabledGames: { type: [String], default: [] },
    commandSnoozes: { type: Map, of: Date, default: {} },
    enabledStores: { type: [String], default: [] },
    maxAbsolutePrice: { type: Number, default: 0 },
    notificationRoleId: { type: String, default: null },
    discountRoleId: { type: String, default: null },
    adminAlertChannelId: { type: String, default: null },
    priceAlerts: { type: [priceAlertSchema], default: [] },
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
    youtubeTitleIncludeWords: { type: [String], default: [] },
    watchlistGameSuggestions: { type: [watchlistGameSuggestionSchema], default: [] },
    adminCommandAccess: { type: adminCommandAccessSchema, default: null },
    adminCommandAccessByCommand: { type: Map, of: adminCommandAccessSchema, default: {} },
    moderationTimeouts: { type: [moderationRecordSchema], default: [] },
    moderationMutes: { type: [moderationRecordSchema], default: [] },
    moderationWarnings: { type: [warningRecordSchema], default: [] },
    moderationWarnBanLimit: { type: Number, default: 0, min: 0 },
    playerCountSubscribed: { type: Boolean, default: false },
    playerCountChannelId: { type: String, default: null },
    playerCountGames: { type: [String], default: [] },
    playerCountInitializing: { type: Boolean, default: false },
    playerCountActivationId: { type: String, default: null },
    playerCountWatchState: {
      type: [{
        gameKey: { type: String, required: true },
        appId: { type: String, required: true },
        playerCount: { type: Number, required: true, min: 0 },
        fetchedAt: { type: Date, required: true },
        lastNotifiedAt: { type: Date, default: null },
        lastDirection: { type: String, enum: ["up", "down"], default: null }
      }],
      default: []
    },
    gameAliases: { type: Map, of: [String], default: {} },
    timezone: { type: String, default: "UTC", maxlength: 100 },
    dlcSubscribed: { type: Boolean, default: false },
    dlcChannelId: { type: String, default: null },
    dlcInitializing: { type: Boolean, default: false },
    dlcActivationId: { type: String, default: null },
    dlcLastError: {
      message: { type: String, default: "" },
      channelId: { type: String, default: null },
      at: { type: Date, default: null }
    },
    newAccountAlertChannelId: { type: String, default: null },
    newAccountAlertsEnabled: { type: Boolean, default: false },
    threatAlertChannelId: { type: String, default: null },
    threatProtectionEnabled: { type: Boolean, default: false },
    permissionRequestChannelId: { type: String, default: null },
    antiRaidAlertChannelId: { type: String, default: null },
    antiRaidThresholds: { type: Object, default: null },
    antiRaidEnabled: { type: Boolean, default: false },
    antiRaidDryRunEnabled: { type: Boolean, default: false },
    adAlertChannelId: { type: String, default: null },
    adProtectionEnabled: { type: Boolean, default: false },
    moderationGuardEnabled: { type: Boolean, default: false },
    warningChannelId: { type: String, default: null },
    botObservations: { type: [botObservationSchema], default: [] },
    purgeAmount: { type: Number, default: 50, min: 1, max: 100 },
    lockedChannelIds: { type: [String], default: [] },
    lockedChannelPermissions: { type: [lockedChannelPermissionSchema], default: [] }
  }, { minimize: false });

  guildSchema.index({ subscribed: 1, notificationChannelId: 1 }, { background: true });
  guildSchema.index({ discountsSubscribed: 1, discountChannelId: 1 }, { background: true });
  guildSchema.index({ youtubeNotificationsEnabled: 1, youtubeNotificationChannelId: 1 }, { background: true });
  guildSchema.index({ dlcSubscribed: 1, dlcChannelId: 1 }, { background: true });
  guildSchema.index({ playerCountSubscribed: 1, playerCountChannelId: 1 }, { background: true });

  const publishChange = guildChangePublisher(context.guildSettingsBus);
  guildSchema.post("updateOne", publishChange);
  guildSchema.post("updateMany", publishChange);
  guildSchema.post("findOneAndUpdate", publishChange);
  guildSchema.post("deleteOne", publishChange);

  guildModerationStateSchema.post("updateOne", publishChange);
  guildModerationStateSchema.post("updateMany", publishChange);
  guildModerationStateSchema.post("findOneAndUpdate", publishChange);
  guildModerationStateSchema.post("deleteOne", publishChange);

  const GuildModel = mongoose.model("Guild", guildSchema);
  const GuildModerationModel = mongoose.model("GuildModeration", guildModerationStateSchema, "guildModeration");

  const { guildSecurityStateSchema } = buildGuildSecuritySchemas({
    mongoose, botObservationSchema, lockedChannelPermissionSchema
  });
  guildSecurityStateSchema.post("updateOne", publishChange);
  guildSecurityStateSchema.post("updateMany", publishChange);
  guildSecurityStateSchema.post("findOneAndUpdate", publishChange);
  guildSecurityStateSchema.post("deleteOne", publishChange);
  const GuildSecurityModel = mongoose.model("GuildSecurity", guildSecurityStateSchema, "guildSecurity");

  const { guildYoutubeStateSchema } = buildGuildYoutubeStateSchemas({ mongoose, youtubeChannelSchema, youtubeChannelRouteSchema });
  guildYoutubeStateSchema.post("updateOne", publishChange);
  guildYoutubeStateSchema.post("updateMany", publishChange);
  guildYoutubeStateSchema.post("findOneAndUpdate", publishChange);
  guildYoutubeStateSchema.post("deleteOne", publishChange);
  const GuildYoutubeStateModel = mongoose.model("GuildYoutubeState", guildYoutubeStateSchema, "guildYoutubeState");

  const { guildFutureReleaseStateSchema } = buildGuildFutureReleaseSchemas({ mongoose, futureReleaseGameSchema });
  guildFutureReleaseStateSchema.post("updateOne", publishChange);
  guildFutureReleaseStateSchema.post("updateMany", publishChange);
  guildFutureReleaseStateSchema.post("findOneAndUpdate", publishChange);
  guildFutureReleaseStateSchema.post("deleteOne", publishChange);
  const GuildFutureReleaseModel = mongoose.model("GuildFutureReleaseState", guildFutureReleaseStateSchema, "guildFutureReleaseState");

  const {
    circuitBreakerSchema,
    systemSchema,
    jobLockSchema,
    adminAlertCooldownSchema,
    fetchSnapshotSchema,
    playerCountSnapshotSchema,
    playerCountHistorySchema,
    reviewTrendSnapshotSchema,
    dealPriceSnapshotSchema,
    newAccountAlertDeliverySchema,
    channelLockRecoverySchema,
    playerCountRecordSchema,
    playerCountWatchSchema,
    permissionRequestSchema,
    protectedResourceSchema,
    webhookSnapshotSchema,
    massModerationWindowSchema,
    auditEntryClaimSchema,
    raidSnapshotSchema,
    raidIncidentSchema,
    adRequestSchema,
    adAttemptSchema,
    bugReportSchema,
    userComplaintSchema,
    feedbackReportSchema,
    operationJournalSchema
  } = buildOperationalSchemas({ mongoose, ONE_DAY_MS, env });
  const CircuitBreakerModel = mongoose.model("CircuitBreaker", circuitBreakerSchema);
  const SystemModel = mongoose.model("System", systemSchema);
  const JobLockModel = mongoose.model("JobLock", jobLockSchema);
  const AdminAlertCooldownModel = mongoose.model("AdminAlertCooldown", adminAlertCooldownSchema);
  const FetchSnapshotModel = mongoose.model("FetchSnapshot", fetchSnapshotSchema);
  const PlayerCountSnapshotModel = mongoose.model("PlayerCountSnapshot", playerCountSnapshotSchema, "playerCountSnapshots");
  const PlayerCountHistoryModel = mongoose.model("PlayerCountHistory", playerCountHistorySchema, "playerCountHistory");
  const ReviewTrendSnapshotModel = mongoose.model("ReviewTrendSnapshot", reviewTrendSnapshotSchema, "reviewTrendSnapshots");
  const DealPriceSnapshotModel = mongoose.model("DealPriceSnapshot", dealPriceSnapshotSchema, "dealPriceSnapshots");
  const NewAccountAlertDeliveryModel = mongoose.model("NewAccountAlertDelivery", newAccountAlertDeliverySchema, "newAccountAlertDeliveries");
  const ChannelLockRecoveryModel = mongoose.model("ChannelLockRecovery", channelLockRecoverySchema, "channelLockRecoveries");
  const PlayerCountRecordModel = mongoose.model("PlayerCountRecord", playerCountRecordSchema, "playerCountRecords");
  const PlayerCountWatchModel = mongoose.model("PlayerCountWatch", playerCountWatchSchema, "guildPlayerCountWatch");
  const PermissionRequestModel = mongoose.model("PermissionRequest", permissionRequestSchema, "guildPermissionRequests");
  const ProtectedResourceModel = mongoose.model("ProtectedResource", protectedResourceSchema, "guildProtectedResources");
  const WebhookSnapshotModel = mongoose.model("WebhookSnapshot", webhookSnapshotSchema, "guildWebhookSnapshots");
  const MassModerationModel = mongoose.model("MassModerationWindow", massModerationWindowSchema, "guildMassModerationWindows");
  const RaidSnapshotModel = mongoose.model("RaidSnapshot", raidSnapshotSchema, "guildRaidSnapshots");
  const AuditEntryClaimModel = mongoose.model("AuditEntryClaim", auditEntryClaimSchema, "guildAuditEntryClaims");
  const RaidIncidentModel = mongoose.model("RaidIncident", raidIncidentSchema, "guildRaidIncidents");
  const AdRequestModel = mongoose.model("AdRequest", adRequestSchema, "guildAdRequests");
  const AdAttemptModel = mongoose.model("AdAttempt", adAttemptSchema, "guildAdAttempts");
  const BugReportModel = mongoose.model("BugReport", bugReportSchema, "bugReports");
  const UserComplaintModel = mongoose.model("UserComplaint", userComplaintSchema, "userComplaints");
  const FeedbackReportModel = mongoose.model("FeedbackReport", feedbackReportSchema, "feedbackReports");
  const OperationJournalModel = mongoose.model("OperationJournal", operationJournalSchema, "operationJournal");

  const { guildAuditLogSchema } = buildAuditLogSchemas({ mongoose, ONE_DAY_MS, env });
  const GuildAuditLogModel = mongoose.model("GuildAuditLog", guildAuditLogSchema, "guildAuditLogs");

  const { guildConfigBackupSchema } = buildConfigBackupSchemas({ mongoose });
  const GuildConfigBackupModel = mongoose.model("GuildConfigBackup", guildConfigBackupSchema, "guildConfigBackups");

  const { guildSuggestedCommandSchema } = buildSuggestedCommandSchemas({ mongoose });
  const GuildSuggestedCommandModel = mongoose.model("GuildSuggestedCommand", guildSuggestedCommandSchema, "guildSuggestedCommands");

  const { guildYoutubeErrorSchema } = buildYoutubeErrorLogSchemas({ mongoose });
  const GuildYoutubeErrorModel = mongoose.model("GuildYoutubeError", guildYoutubeErrorSchema, "guildYoutubeErrors");

  const { guildDeadLetterSchema } = buildDeadLetterLogSchemas({ mongoose });
  const GuildDeadLetterModel = mongoose.model("GuildDeadLetter", guildDeadLetterSchema, "guildDeadLetters");

  const {
    guildSeenDiscountSchema,
    guildSeenUpdateSchema,
    guildSeenYoutubeSchema,
    guildSeenDlcSchema
  } = buildSeenSchemas({ mongoose, ONE_DAY_MS, env });
  const GuildSeenDiscountModel = mongoose.model("GuildSeenDiscount", guildSeenDiscountSchema, "guildSeenDiscounts");
  const GuildSeenUpdateModel = mongoose.model("GuildSeenUpdate", guildSeenUpdateSchema, "guildSeenUpdates");
  const GuildSeenYoutubeModel = mongoose.model("GuildSeenYoutube", guildSeenYoutubeSchema, "guildSeenYoutube");
  const GuildSeenDlcModel = mongoose.model("GuildSeenDlc", guildSeenDlcSchema, "guildSeenDlc");

  const {
    notificationOutboxSchema,
    notificationOutboxSentSchema,
    notificationHistorySchema,
    deadLetterReplaySchema
  } = buildOutboxSchemas({ mongoose, ONE_DAY_MS, env });
  const NotificationOutboxModel = mongoose.model("NotificationOutbox", notificationOutboxSchema, "notificationOutbox");
  const NotificationOutboxSentModel = mongoose.model("NotificationOutboxSent", notificationOutboxSentSchema, "notificationOutboxSent");
  const NotificationHistoryModel = mongoose.model("NotificationHistory", notificationHistorySchema, "notificationHistory");
  const NotificationDeadLetterReplayModel = mongoose.model("NotificationDeadLetterReplay", deadLetterReplaySchema, "notificationDeadLetterReplay");

  return {
    GuildModel,
    GuildModerationModel,
    GuildSecurityModel,
    GuildYoutubeStateModel,
    GuildFutureReleaseModel,
    GuildAuditLogModel,
    GuildConfigBackupModel,
    GuildSuggestedCommandModel,
    GuildYoutubeErrorModel,
    GuildDeadLetterModel,
    CircuitBreakerModel,
    SystemModel,
    JobLockModel,
    AdminAlertCooldownModel,
    FetchSnapshotModel,
    PlayerCountSnapshotModel,
    PlayerCountHistoryModel,
    ReviewTrendSnapshotModel,
    DealPriceSnapshotModel,
    NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel,
    PlayerCountRecordModel,
    PlayerCountWatchModel,
    PermissionRequestModel,
    ProtectedResourceModel,
    WebhookSnapshotModel,
    MassModerationModel,
    RaidSnapshotModel,
    AuditEntryClaimModel,
    RaidIncidentModel,
    AdRequestModel,
    AdAttemptModel,
    BugReportModel,
    OperationJournalModel,
    UserComplaintModel,
    GuildSeenDiscountModel,
    GuildSeenUpdateModel,
    GuildSeenYoutubeModel,
    GuildSeenDlcModel,
    NotificationOutboxModel,
    NotificationOutboxSentModel,
    NotificationHistoryModel,
    FeedbackReportModel,
    NotificationDeadLetterReplayModel
  };
}

const mongoModelsModule = {
  buildFrom: buildMongoModelsFrom
};

export default mongoModelsModule;

