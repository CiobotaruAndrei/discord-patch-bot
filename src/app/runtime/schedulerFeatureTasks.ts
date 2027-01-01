import { createModerationCleanupTask } from "../scheduler/moderationCleanupTask.js";
import { createDatabaseBackupTask } from "../scheduler/databaseBackupTask.js";
import { createDepartedGuildsTask } from "../scheduler/departedGuildsTask.js";
import { createWeeklyOperatorReportTask } from "../scheduler/weeklyOperatorReportTask.js";
import { createWeeklyOperatorReport } from "../../features/operator-report/weeklyOperatorReport.js";
import { createDailyDatabaseBackup, type BackupSource } from "../../infra/mongo/databaseBackup.js";
import { createDepartedGuildCleanup } from "../../features/guild-config/departedGuildCleanup.js";
import { createExpiredBanRuntime } from "../../features/moderation/expiredBanRuntime.js";
import { createUnfinishedCommandsRuntime } from "./unfinishedCommandsRuntime.js";
import { createChannelLockRecoveryTask } from "../scheduler/channelLockRecoveryTask.js";
import { createChannelLockRecoveryRuntime } from "../../features/channel-lock/channelLockRecoveryRuntime.js";
import { setLockedChannelPermissionState } from "../../features/channel-lock/lockedChannelsRepository.js";

import { namedTask, type BackgroundTask } from "./backgroundTask.js";
import type { MetricRecorders } from "../../shared/metricRecorderPorts.js";
import type { RuntimeServices, SchedulerMongoContext } from "../appRuntimeContracts.js";

type ModerationLifecycle = ReturnType<typeof import("../../features/moderation/moderationLifecycleRuntime.js")["createModerationLifecycleRuntime"]>;

export type SchedulerFeatureTasks = readonly BackgroundTask[];

type SchedulerFeatureInput = {
  readonly mongo: SchedulerMongoContext;
  readonly database: () => BackupSource | undefined;
  readonly client: RuntimeServices["client"];
  readonly recorders: MetricRecorders;
  readonly moderationLifecycleRuntime: ModerationLifecycle;
  readonly errorMessage: (err: unknown) => string;
  readonly errorDetail: (err: unknown) => string;
};

export function createSchedulerFeatureTasks(input: SchedulerFeatureInput): SchedulerFeatureTasks {
  const { mongo, database, client, recorders, moderationLifecycleRuntime, errorMessage, errorDetail } = input;
  const { logger, adminAlert, env } = mongo;
  const reporting = { logger, adminAlert, errorMessage, errorDetail };

  const expiredBans = createExpiredBanRuntime({ ModerationCaseModel: mongo.ModerationCaseModel, guildLanguages: mongo.guildLanguages, logger, adminAlert });

  const settleUnfinishedCommands = createUnfinishedCommandsRuntime({ mongo, client });

  const moderationCleanup = createModerationCleanupTask({
    cleanupExpired: async () => {
      await settleUnfinishedCommands();
      await expiredBans.liftExpired(client);
      await moderationLifecycleRuntime.cleanupExpired();
      await moderationLifecycleRuntime.reconcileClient(client);
    },
    ...reporting, metrics: recorders.moderationCleanup
  });

  const channelLockRecovery = createChannelLockRecoveryTask({
    runRecoveryCycle: () => createChannelLockRecoveryRuntime({
      RecoveryModel: mongo.ChannelLockRecoveryModel,
      fetchChannel: async (_guildId, channelId) => (await Promise.resolve(client.channels?.fetch(channelId, { force: true }))) ?? null,
      persistState: (guildId, channelId, previous, locked) =>
        setLockedChannelPermissionState(mongo.GuildModel, guildId, channelId, previous, locked),
      logger
    }).runRecoveryCycle(),
    ...reporting, metrics: recorders.channelLockRecovery
  });

  const databaseBackup = env.DATABASE_BACKUP_ENABLED
    ? createDatabaseBackupTask({
      ...reporting,
      metrics: recorders.databaseBackup,
      backUpIfDue: createDailyDatabaseBackup({
        source: () => {
          const source = database();
          if (!source) throw new Error("Baza de date nu este conectata");
          return source;
        },
        directory: env.DATABASE_BACKUP_DIR,
        keep: env.DATABASE_BACKUP_KEEP,
        logger
      })
    })
    : null;

  const departedGuilds = createDepartedGuildsTask({
    ...reporting,
    metrics: recorders.departedGuilds,
    reconcile: createDepartedGuildCleanup({ store: mongo.departedGuildStore, client, logger })
  });

  const weeklyOperatorReport = env.ADMIN_WEBHOOK_URL
    ? createWeeklyOperatorReportTask({
      sendIfDue: createWeeklyOperatorReport({
        activity: mongo.operatorActivity, client, loadSourceHealth: mongo.loadSourceHealth,
        loadSourceActivity: mongo.loadSourceActivity, send: mongo.sendOperatorReport, logger
      }),
      logger,
      errorDetail
    })
    : null;

  return [
    namedTask("moderation-cleanup", moderationCleanup),
    namedTask("channel-lock-recovery", channelLockRecovery),
    namedTask("departed-guilds", departedGuilds),
    ...(databaseBackup ? [namedTask("database-backup", databaseBackup)] : []),
    ...(weeklyOperatorReport ? [namedTask("weekly-operator-report", weeklyOperatorReport)] : [])
  ];
}

export function createIdleSchedulerFeatureTasks(): SchedulerFeatureTasks {
  return [];
}
