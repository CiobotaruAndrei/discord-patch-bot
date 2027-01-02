import type mongoModels from "../../infra/mongo/models.js";
import type { ChannelLockRecoveryRecord } from "../../features/channel-lock/channelLockRecoveryRepository.js";
import type { GuildAuditLogRecord } from "../../features/admin-records/auditLogRepository.js";
import type { GuildSuggestedCommandRecord } from "../../features/admin-records/suggestedCommandsRepository.js";
import type { GuildConfigBackupRecord } from "../../features/config-backup/configBackupRepository.js";
import type { GuildDeadLetterRecord } from "../../features/dead-letters/deadLetterRepository.js";
import type { GuildYoutubeErrorRecord } from "../../features/youtube/youtubeErrorsRepository.js";
import type { OutboxJob } from "../../features/notification-delivery/outboxTypes.js";
import type { OperationJournalDoc } from "../../shared/operationJournalContracts.js";
import type { PlayerCountSnapshotLeanDoc } from "../../features/player-count/playerCountTypes.js";
import type { PlayerCountHistoryLeanDoc } from "../../features/player-count/playerCountTypes.js";
import type { PlayerCountRecordLeanDoc } from "../../features/player-count/playerCountTypes.js";
import type { PlayerCountWatchRecord } from "../../features/player-count/playerCountWatchRepository.js";
import type { ReviewTrendLeanDoc } from "../../features/game-info/reviewTrendSnapshotService.js";
import type { SystemStateDoc } from "../../infra/mongo/systemState.js";
import type { JobLockDocumentLike } from "../../infra/mongo/locks.js";
import type { AdminAlertCooldownDoc } from "../../infra/mongo/adminAlertCooldowns.js";
import type { CircuitBreakerDoc } from "../../sources/updates/updatesContracts.js";
import type { SeenVideoDocument } from "../../features/youtube/youtubeRepository.js";
import type { GuildAdminAccessDoc } from "../../features/admin-access/adminGuardContracts.js";
import type { AdminAlertGuildDoc } from "../../features/admin-alerts/adminAlertDestinations.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import type { DlcGuildDoc } from "../../features/dlc/dlcNotificationService.js";
import type { FutureReleaseGuildPreferences } from "../../features/future-release/futureReleaseStateReader.js";
import type { FutureReleaseStateDoc } from "../../features/future-release/futureReleaseStateReader.js";
import type { MilestoneGuildDoc } from "../../features/player-count/playerCountTypes.js";
import type { YoutubeSliceDocument } from "../../features/youtube/youtubeStateReader.js";
import type { GuildExportDocument } from "../../scripts/export-guild-configs.js";

type IsAny<Value> = 0 extends 1 & Value ? true : false;
type Plain = string | number | boolean | bigint | null | undefined | Date | { toHexString: () => string };
type WithoutAny<Value> = IsAny<Value> extends true ? unknown
  : Value extends Plain ? Value
  : Value extends ReadonlyArray<infer Item> ? Array<WithoutAny<Item>>
  : Value extends object ? { [Key in keyof Value]: WithoutAny<Value[Key]> }
  : Value;
type WithoutNull<Document> = { [Key in keyof Document]: Key extends "_id" ? NonNullable<WithoutAny<Document[Key]>> : WithoutAny<Document[Key]> };

async function readEverything(models: ReturnType<typeof mongoModels.buildFrom>) {
  return {
    ChannelLockRecoveryModel: await models.ChannelLockRecoveryModel.find({}).lean(),
    GuildAuditLogModel: await models.GuildAuditLogModel.find({}).lean(),
    GuildSuggestedCommandModel: await models.GuildSuggestedCommandModel.find({}).lean(),
    GuildConfigBackupModel: await models.GuildConfigBackupModel.find({}).lean(),
    GuildDeadLetterModel: await models.GuildDeadLetterModel.find({}).lean(),
    GuildYoutubeErrorModel: await models.GuildYoutubeErrorModel.find({}).lean(),
    NotificationOutboxModel: await models.NotificationOutboxModel.find({}).lean(),
    OperationJournalModel: await models.OperationJournalModel.find({}).lean(),
    PlayerCountSnapshotModel: await models.PlayerCountSnapshotModel.find({}).lean(),
    PlayerCountHistoryModel: await models.PlayerCountHistoryModel.find({}).lean(),
    PlayerCountRecordModel: await models.PlayerCountRecordModel.find({}).lean(),
    PlayerCountWatchModel: await models.PlayerCountWatchModel.find({}).lean(),
    ReviewTrendSnapshotModel: await models.ReviewTrendSnapshotModel.find({}).lean(),
    SystemModel: await models.SystemModel.find({}).lean(),
    JobLockModel: await models.JobLockModel.find({}).lean(),
    AdminAlertCooldownModel: await models.AdminAlertCooldownModel.find({}).lean(),
    CircuitBreakerModel: await models.CircuitBreakerModel.find({}).lean(),
    GuildSeenYoutubeModel: await models.GuildSeenYoutubeModel.find({}).lean(),
    GuildSecurityModel: await models.GuildSecurityModel.find({}).lean(),
    GuildModerationModel: await models.GuildModerationModel.find({}).lean(),
    GuildModel: await models.GuildModel.find({}).lean(),
    GuildFutureReleaseModel: await models.GuildFutureReleaseModel.find({}).lean(),
    GuildYoutubeStateModel: await models.GuildYoutubeStateModel.find({}).lean()
  };
}

type Documents = Awaited<ReturnType<typeof readEverything>>;
type Collections = { [Name in keyof Documents]: WithoutNull<Documents[Name][number]> } & {
  everyGuildCollection: WithoutNull<Documents["GuildModel"][number]> & GuildSlice<"GuildSecurityModel"> & GuildSlice<"GuildModerationModel"> & GuildSlice<"GuildYoutubeStateModel"> & GuildSlice<"GuildFutureReleaseModel">;
};
type GuildSlice<Name extends keyof Documents> = Omit<WithoutNull<Documents[Name][number]>, "_id" | "schemaVersion">;
type Read<Name extends keyof Collections, Declared> = [string extends keyof Declared ? never : Exclude<keyof Declared, keyof Collections[Name]>] extends [never] ? Collections[Name] : { missingFromSchema: Exclude<keyof Declared, keyof Collections[Name]> };

export const STORED_DOCUMENTS = {
  ChannelLockRecoveryRecord: (document: Read<"ChannelLockRecoveryModel", ChannelLockRecoveryRecord>): ChannelLockRecoveryRecord => document,
  GuildAuditLogRecord: (document: Read<"GuildAuditLogModel", GuildAuditLogRecord>): GuildAuditLogRecord => document,
  GuildSuggestedCommandRecord: (document: Read<"GuildSuggestedCommandModel", GuildSuggestedCommandRecord>): GuildSuggestedCommandRecord => document,
  GuildConfigBackupRecord: (document: Read<"GuildConfigBackupModel", GuildConfigBackupRecord>): GuildConfigBackupRecord => document,
  GuildDeadLetterRecord: (document: Read<"GuildDeadLetterModel", GuildDeadLetterRecord>): GuildDeadLetterRecord => document,
  GuildYoutubeErrorRecord: (document: Read<"GuildYoutubeErrorModel", GuildYoutubeErrorRecord>): GuildYoutubeErrorRecord => document,
  OutboxJob: (document: Read<"NotificationOutboxModel", OutboxJob>): OutboxJob => document,
  OperationJournalDoc: (document: Read<"OperationJournalModel", OperationJournalDoc>): OperationJournalDoc => document,
  PlayerCountSnapshotLeanDoc: (document: Read<"PlayerCountSnapshotModel", PlayerCountSnapshotLeanDoc>): PlayerCountSnapshotLeanDoc => document,
  PlayerCountHistoryLeanDoc: (document: Read<"PlayerCountHistoryModel", PlayerCountHistoryLeanDoc>): PlayerCountHistoryLeanDoc => document,
  PlayerCountRecordLeanDoc: (document: Read<"PlayerCountRecordModel", PlayerCountRecordLeanDoc>): PlayerCountRecordLeanDoc => document,
  PlayerCountWatchRecord: (document: Read<"PlayerCountWatchModel", PlayerCountWatchRecord>): PlayerCountWatchRecord => document,
  ReviewTrendLeanDoc: (document: Read<"ReviewTrendSnapshotModel", ReviewTrendLeanDoc>): ReviewTrendLeanDoc => document,
  SystemStateDoc: (document: Read<"SystemModel", SystemStateDoc>): SystemStateDoc => document,
  JobLockDocumentLike: (document: Read<"JobLockModel", JobLockDocumentLike>): JobLockDocumentLike => document,
  AdminAlertCooldownDoc: (document: Read<"AdminAlertCooldownModel", AdminAlertCooldownDoc>): AdminAlertCooldownDoc => document,
  CircuitBreakerDoc: (document: Read<"CircuitBreakerModel", CircuitBreakerDoc>): CircuitBreakerDoc => document,
  SeenVideoDocument: (document: Read<"GuildSeenYoutubeModel", SeenVideoDocument>): SeenVideoDocument => document,
  GuildAdminAccessDoc: (document: Read<"GuildModel", GuildAdminAccessDoc>): GuildAdminAccessDoc => document,
  AdminAlertGuildDoc: (document: Read<"GuildModel", AdminAlertGuildDoc>): AdminAlertGuildDoc => document,
  GuildSettings: (document: Read<"everyGuildCollection", GuildSettings>): GuildSettings => document,
  DlcGuildDoc: (document: Read<"GuildModel", DlcGuildDoc>): DlcGuildDoc => document,
  FutureReleaseGuildPreferences: (document: Read<"GuildModel", FutureReleaseGuildPreferences>): FutureReleaseGuildPreferences => document,
  FutureReleaseStateDoc: (document: Read<"GuildFutureReleaseModel", FutureReleaseStateDoc>): FutureReleaseStateDoc => document,
  MilestoneGuildDoc: (document: Read<"GuildModel", MilestoneGuildDoc>): MilestoneGuildDoc => document,
  YoutubeSliceDocument: (document: Read<"GuildYoutubeStateModel", YoutubeSliceDocument>): YoutubeSliceDocument => document,
  GuildExportDocument: (document: Read<"GuildModel", GuildExportDocument>): GuildExportDocument => document
};
