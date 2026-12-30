"use strict";

import type * as Mongoose from "mongoose";
import type { CurrencyCode, CurrencyRegistry } from "../../shared/currencyTypes.js";
import type { MongoModelEnv } from "./mongoModelEnv.js";
import { BOT_LANGUAGES, DEFAULT_BOT_LANGUAGE } from "../../shared/language/botLanguage.js";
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
  const { lockedChannelPermissionSchema, botObservationSchema, guildModerationStateSchema } = buildGuildModerationSchemas({ mongoose });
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
    language: { type: String, enum: [...BOT_LANGUAGES], default: DEFAULT_BOT_LANGUAGE },
    updateMessageTemplate: { type: String, default: null, maxlength: 500 },
    discountMessageTemplate: { type: String, default: null, maxlength: 500 },
    currency: { type: String, enum: Object.keys(SUPPORTED_CURRENCIES), default: DEFAULT_CURRENCY },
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
    watchlistGameSuggestions: { type: [watchlistGameSuggestionSchema], default: [] },
    adminCommandAccess: { type: adminCommandAccessSchema, default: null },
    adminCommandAccessByCommand: { type: Map, of: adminCommandAccessSchema, default: {} },
    playerCountSubscribed: { type: Boolean, default: false },
    playerCountChannelId: { type: String, default: null },
    playerCountGames: { type: [String], default: [] },
    playerCountInitializing: { type: Boolean, default: false },
    playerCountActivationId: { type: String, default: null },
    playerCountLastError: {
      message: { type: String, default: "" },
      channelId: { type: String, default: null },
      at: { type: Date, default: null }
    },
    gameAliases: { type: Map, of: [String], default: {} },
    timezone: { type: String, default: "UTC", maxlength: 100 },
    digestEnabled: { type: Boolean, default: false },
    digestChannelId: { type: String, default: null },
    digestHour: { type: Number, default: 9, min: 0, max: 23 },
    digestLastSentDay: { type: String, default: null },
    dlcSubscribed: { type: Boolean, default: false },
    dlcChannelId: { type: String, default: null },
    dlcInitializing: { type: Boolean, default: false },
    dlcActivationId: { type: String, default: null },
    dlcBaselineSeeded: { type: Boolean, default: false },
    dlcBaselinedGames: { type: [String], default: undefined },
    updatesBaselinedGames: { type: [String], default: undefined },
    discountsBaselinedStores: { type: [String], default: undefined },
    digestLastError: {
      message: { type: String, default: "" },
      channelId: { type: String, default: null },
      at: { type: Date, default: null }
    },
    dlcLastError: {
      message: { type: String, default: "" },
      channelId: { type: String, default: null },
      at: { type: Date, default: null }
    }
  }, { minimize: false });

  guildSchema.index({ subscribed: 1, notificationChannelId: 1 }, { background: true });
  guildSchema.index({ discountsSubscribed: 1, discountChannelId: 1 }, { background: true });
  guildSchema.index({ dlcSubscribed: 1, dlcChannelId: 1 }, { background: true });
  guildSchema.index({ digestEnabled: 1, digestChannelId: 1 }, { background: true });
  guildSchema.index({ playerCountSubscribed: 1, playerCountChannelId: 1 }, { background: true });

  const { guildSecurityStateSchema } = buildGuildSecuritySchemas({
    mongoose, botObservationSchema, lockedChannelPermissionSchema
  });

  const { guildYoutubeStateSchema } = buildGuildYoutubeStateSchemas({ mongoose, youtubeChannelSchema, youtubeChannelRouteSchema });

  const { guildFutureReleaseStateSchema } = buildGuildFutureReleaseSchemas({ mongoose, futureReleaseGameSchema });

  const publishChange = guildChangePublisher(context.guildSettingsBus);
  for (const schema of [guildSchema, guildModerationStateSchema, guildSecurityStateSchema, guildYoutubeStateSchema, guildFutureReleaseStateSchema]) {
    for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "deleteOne"] as const) schema.post(operation, publishChange);
  }

  const {
    circuitBreakerSchema,
    systemSchema,
    jobLockSchema,
    adminAlertCooldownSchema,
    guildDepartureSchema,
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
    changeReviewSchema,
    unfinishedSanctionSchema,
    raidSnapshotSchema,
    raidIncidentSchema,
    adRequestSchema,
    moderationCaseSchema,
    personalPriceAlertSchema,
    operatorActivitySchema,
    adAttemptSchema,
    bugReportSchema,
    userComplaintSchema,
    operationJournalSchema
  } = buildOperationalSchemas({ mongoose, ONE_DAY_MS });

  const { guildAuditLogSchema } = buildAuditLogSchemas({ mongoose, ONE_DAY_MS, env });

  const { guildConfigBackupSchema } = buildConfigBackupSchemas({ mongoose });

  const { guildSuggestedCommandSchema } = buildSuggestedCommandSchemas({ mongoose });

  const { guildYoutubeErrorSchema } = buildYoutubeErrorLogSchemas({ mongoose });

  const { guildDeadLetterSchema } = buildDeadLetterLogSchemas({ mongoose });

  const {
    guildSeenDiscountSchema,
    guildSeenUpdateSchema,
    guildSeenYoutubeSchema,
    guildSeenDlcSchema
  } = buildSeenSchemas({ mongoose, ONE_DAY_MS, env });

  const {
    notificationOutboxSchema,
    notificationOutboxSentSchema
  } = buildOutboxSchemas({ mongoose, ONE_DAY_MS, env });

  return {
    infrastructure: {
      CircuitBreakerModel: mongoose.model("CircuitBreaker", circuitBreakerSchema),
      SystemModel: mongoose.model("System", systemSchema),
      JobLockModel: mongoose.model("JobLock", jobLockSchema),
      AdminAlertCooldownModel: mongoose.model("AdminAlertCooldown", adminAlertCooldownSchema),
      GuildDepartureModel: mongoose.model("GuildDeparture", guildDepartureSchema, "guildDepartures"),
      FetchSnapshotModel: mongoose.model("FetchSnapshot", fetchSnapshotSchema),
      OperatorActivityModel: mongoose.model("OperatorActivity", operatorActivitySchema, "operatorActivity")
    },
    collections: {
      GuildModel: mongoose.model("Guild", guildSchema),
      GuildModerationModel: mongoose.model("GuildModeration", guildModerationStateSchema, "guildModeration"),
      GuildSecurityModel: mongoose.model("GuildSecurity", guildSecurityStateSchema, "guildSecurity"),
      GuildYoutubeStateModel: mongoose.model("GuildYoutubeState", guildYoutubeStateSchema, "guildYoutubeState"),
      GuildFutureReleaseModel: mongoose.model("GuildFutureReleaseState", guildFutureReleaseStateSchema, "guildFutureReleaseState"),
      PlayerCountSnapshotModel: mongoose.model("PlayerCountSnapshot", playerCountSnapshotSchema, "playerCountSnapshots"),
      PlayerCountHistoryModel: mongoose.model("PlayerCountHistory", playerCountHistorySchema, "playerCountHistory"),
      ReviewTrendSnapshotModel: mongoose.model("ReviewTrendSnapshot", reviewTrendSnapshotSchema, "reviewTrendSnapshots"),
      DealPriceSnapshotModel: mongoose.model("DealPriceSnapshot", dealPriceSnapshotSchema, "dealPriceSnapshots"),
      NewAccountAlertDeliveryModel: mongoose.model("NewAccountAlertDelivery", newAccountAlertDeliverySchema, "newAccountAlertDeliveries"),
      ChannelLockRecoveryModel: mongoose.model("ChannelLockRecovery", channelLockRecoverySchema, "channelLockRecoveries"),
      PlayerCountRecordModel: mongoose.model("PlayerCountRecord", playerCountRecordSchema, "playerCountRecords"),
      PlayerCountWatchModel: mongoose.model("PlayerCountWatch", playerCountWatchSchema, "guildPlayerCountWatch"),
      PermissionRequestModel: mongoose.model("PermissionRequest", permissionRequestSchema, "guildPermissionRequests"),
      ProtectedResourceModel: mongoose.model("ProtectedResource", protectedResourceSchema, "guildProtectedResources"),
      WebhookSnapshotModel: mongoose.model("WebhookSnapshot", webhookSnapshotSchema, "guildWebhookSnapshots"),
      MassModerationModel: mongoose.model("MassModerationWindow", massModerationWindowSchema, "guildMassModerationWindows"),
      RaidSnapshotModel: mongoose.model("RaidSnapshot", raidSnapshotSchema, "guildRaidSnapshots"),
      AuditEntryClaimModel: mongoose.model("AuditEntryClaim", auditEntryClaimSchema, "guildAuditEntryClaims"),
      UnfinishedSanctionModel: mongoose.model("UnfinishedSanction", unfinishedSanctionSchema, "guildUnfinishedSanctions"),
      ChangeReviewModel: mongoose.model("ChangeReview", changeReviewSchema, "guildChangeReviews"),
      RaidIncidentModel: mongoose.model("RaidIncident", raidIncidentSchema, "guildRaidIncidents"),
      AdRequestModel: mongoose.model("AdRequest", adRequestSchema, "guildAdRequests"),
      AdAttemptModel: mongoose.model("AdAttempt", adAttemptSchema, "guildAdAttempts"),
      PersonalPriceAlertModel: mongoose.model("PersonalPriceAlert", personalPriceAlertSchema, "personalPriceAlerts"),
      ModerationCaseModel: mongoose.model("ModerationCase", moderationCaseSchema, "guildModerationCases"),
      BugReportModel: mongoose.model("BugReport", bugReportSchema, "bugReports"),
      UserComplaintModel: mongoose.model("UserComplaint", userComplaintSchema, "userComplaints"),
      OperationJournalModel: mongoose.model("OperationJournal", operationJournalSchema, "operationJournal"),
      GuildAuditLogModel: mongoose.model("GuildAuditLog", guildAuditLogSchema, "guildAuditLogs"),
      GuildConfigBackupModel: mongoose.model("GuildConfigBackup", guildConfigBackupSchema, "guildConfigBackups"),
      GuildSuggestedCommandModel: mongoose.model("GuildSuggestedCommand", guildSuggestedCommandSchema, "guildSuggestedCommands"),
      GuildYoutubeErrorModel: mongoose.model("GuildYoutubeError", guildYoutubeErrorSchema, "guildYoutubeErrors"),
      GuildDeadLetterModel: mongoose.model("GuildDeadLetter", guildDeadLetterSchema, "guildDeadLetters"),
      GuildSeenDiscountModel: mongoose.model("GuildSeenDiscount", guildSeenDiscountSchema, "guildSeenDiscounts"),
      GuildSeenUpdateModel: mongoose.model("GuildSeenUpdate", guildSeenUpdateSchema, "guildSeenUpdates"),
      GuildSeenYoutubeModel: mongoose.model("GuildSeenYoutube", guildSeenYoutubeSchema, "guildSeenYoutube"),
      GuildSeenDlcModel: mongoose.model("GuildSeenDlc", guildSeenDlcSchema, "guildSeenDlc"),
      NotificationOutboxModel: mongoose.model("NotificationOutbox", notificationOutboxSchema, "notificationOutbox"),
      NotificationOutboxSentModel: mongoose.model("NotificationOutboxSent", notificationOutboxSentSchema, "notificationOutboxSent")
    }
  };
}

export type FeatureCollections = ReturnType<typeof buildMongoModelsFrom>["collections"];

function buildEveryModelFrom(context: MongoModelsContext) {
  const { infrastructure, collections } = buildMongoModelsFrom(context);
  return { ...infrastructure, ...collections };
}

const mongoModelsModule = {
  buildFrom: buildEveryModelFrom,
  buildGroupsFrom: buildMongoModelsFrom
};

export default mongoModelsModule;
