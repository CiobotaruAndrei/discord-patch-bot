import type { AdminAlertKind } from "../shared/adminAlertKinds.js";
import type { GuildSliceModel } from "../shared/guildDomainSliceStore.js";
import type { GuildLanguageRunner } from "../shared/language/guildLanguage.js";
import type { UntrustedContentInspection } from "../features/threat-inspection/untrustedContentInspection.js";
import type { LoggerFunction } from "../shared/logging.js";
import type { TextPerLanguage } from "../shared/language/botLanguage.js";
import type { MongoCommandEvents } from "../infra/mongo/commandTimings.js";

import type { IngressActivityTracker } from "./lifecycle/ingressActivityTracker.js";
import type { GuildSettingsEventBus } from "../infra/mongo/guildSettingsEventBus.js";
import type { HttpServerMetricRecorder, MetricRecorders } from "../shared/metricRecorderPorts.js";
import type { HttpRequestOptions } from "../sources/httpRequestTypes.js";
import type { ActiveLocks } from "../infra/mongo/locks.js";
import type { BotMetrics } from "./health/metricsTypes.js";
import type { RateLimiter } from "./health/rateLimitTypes.js";
import type { CronController } from "./scheduler/schedulerTypes.js";
import type { BotConfig, ConfigLoadResult, GameConfig } from "../config/configTypes.js";
import type { RuntimeEnv } from "../config/runtimeEnvTypes.js";
import type { CommandCacheSizes } from "../features/command-cache/commandCacheTypes.js";
import type { DealInfo, FetchResult } from "../sources/sourceTypes.js";
import type { CreateCronControllerDeps } from "./scheduler/cron.js";
import type { CreateHousekeepingDeps, HousekeepingController } from "./scheduler/housekeeping.js";
import type { MongoPorts } from "../infra/mongo/mongoPorts.js";
import type { SourcePorts } from "../sources/sourceRegistryPorts.js";
import type { CreateOutboxWorkerDeps, OutboxDrainResult, OutboxWorker } from "./scheduler/outboxWorker.js";
import type { CreateHttpServerDeps } from "./health/httpServer.js";
import type { RegisterDiscordEventsDeps, RegisterMongoEventsDeps } from "./lifecycle/events.js";
import type { LifecycleDiscordChannel, LifecycleDiscordInteraction, LifecycleEventClient, LifecycleState } from "./lifecycle/lifecycleContracts.js";
import type { CreateShutdownControllerDeps, ShutdownController } from "./lifecycle/shutdown.js";
import type { OutboxDiscordClient } from "../features/notification-delivery/outboundChannel.js";
import type { RedisRuntime } from "../infra/redis/redisClient.js";
import type { GuildSettings } from "../features/guild-config/guildSettingsTypes.js";

import type { GuildAuditLogModelLike } from "../features/admin-records/auditLogRepository.js";
import type { PermissionRequestModelLike } from "../features/moderation-guard/permissionRequestRepository.js";
import type { ProtectedResourceModelLike } from "../features/protected-resources/protectedResourceRepository.js";
import type { RaidIncidentModelLike } from "../features/anti-raid/antiRaidIncidentRepository.js";
import type { PeriodicCheck } from "../features/notification-delivery/periodicCheck.js";
import type { ModerationCaseModelLike } from "../features/moderation/moderationCaseRepository.js";
import type { AdRequestModelLike, AdAttemptModelLike } from "../features/ad-protection/adProtectionRepository.js";
import type { RaidInterventionSeam } from "../features/anti-raid/antiRaidInterventionSeam.js";
import type { ModerationGuildModel } from "../features/moderation/moderationModel.js";
import type { GuildWriteModel } from "../features/guild-config/guildDocumentWrites.js";
import type { NewAccountAlertDeliveryModelLike } from "../features/account-security/newAccountAlertDedup.js";
import type { OperationJournalModelLike } from "../shared/operationJournalContracts.js";
import type { ChannelLockRecoveryModelLike } from "../features/channel-lock/channelLockRecoveryRepository.js";
import type { WebhookSnapshotModelLike } from "../features/webhook-guard/webhookSnapshotRepository.js";
import type { MassModerationModelLike } from "../features/mass-moderation/massModerationRepository.js";
import type { AuditEntryClaimModelLike } from "../features/change-review/handledChanges.js";
import type { UnfinishedSanctionModelLike } from "../features/moderation-guard/unfinishedSanctions.js";
import type { ChangeReviewModelLike } from "../features/change-review/reviewCoverage.js";
import type { RaidSnapshotModelLike } from "../features/anti-raid/raidSnapshotRepository.js";

import type { OperatorActivityStore } from "../features/operator-report/operatorActivity.js";
import type { OperatorReportPayload } from "../features/operator-report/weeklyOperatorReport.js";
import type { SourceActivities } from "../sources/sourceActivity.js";
import type { SourceHealthDoc } from "../sources/sourceHealth.js";
import type { DepartedGuildStore } from "../features/guild-config/departedGuildCleanup.js";
import type { BackupSource } from "../infra/mongo/databaseBackup.js";

export interface CommandRuntime {
  cleanCache: () => void;
  drainOutbox: (client: OutboxDiscordClient, shouldAbort?: () => boolean) => Promise<OutboxDrainResult> | OutboxDrainResult;
  getCacheSizes: () => CommandCacheSizes;
  handleInteraction: (interaction: LifecycleDiscordInteraction, games: readonly GameConfig[]) => Promise<unknown>;
  registerSlashCommands: (token: string, clientId: string) => Promise<void>;
  canSendEmbeds: (channel: LifecycleDiscordChannel, botId: string) => boolean;
  setDealsCache: (currency: string, data: DealInfo[]) => void;
  setGlobalCacheTtl: (ms: number) => void;
  setUpdatesCache: (data: FetchResult[] | null) => void;
}

interface SchedulerCommandRuntime extends CommandRuntime {
  periodicChecks: readonly PeriodicCheck[];
}

export interface ScraperRuntime {
  attachMetrics: (metrics: BotMetrics) => void;
  cleanEnrichedCache: () => void;
  getEnrichedCacheSize: () => number;
  httpReq: (method: string, url: string, options?: HttpRequestOptions) => Promise<{ data: unknown; headers?: Record<string, unknown> }>;
}

export interface HttpServerLike {
  on: (event: "error", listener: (err: Error) => void) => void;
  listen: (port: number | string, callback?: () => void) => void;
  close: (callback?: (err?: Error) => void) => void;
}

export type BootValidatedEnv = RuntimeEnv & { MONGO_URI: string; DISCORD_TOKEN: string };

interface RequestContextLike {
  run: <T>(store: { requestId: string; abortSignal?: AbortSignal }, callback: () => T) => T;
}

export interface MongoContextLike {
  logger: LoggerFunction;
  env: BootValidatedEnv;
  acquireDbLock: (jobName: string, ttlMs: number) => Promise<string | null>;
  renewDbLock: (jobName: string, token: string, ttlMs: number) => Promise<boolean>;
  releaseDbLock: (jobName: string, token: string) => Promise<void>;
  activeLocks: ActiveLocks;
  waitForMongoReady: (timeoutMs?: number) => Promise<boolean>;
  cleanGuildCache: () => void;
  getGuildCacheSize: () => number;
  guildLanguages: GuildLanguageRunner;
  adminAlert: (kind: AdminAlertKind, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string) => Promise<boolean>;
  guildSettingsBus: GuildSettingsEventBus;
  operatorActivity: OperatorActivityStore;
  setAdminAlertDiscordClient: (client: DiscordClientLike | null) => void;
  runMigrations: (logger: MongoContextLike["logger"]) => Promise<{ applied: number[] }>;
  requestContext: RequestContextLike;
  loadFetchSnapshot: (id: string) => Promise<{ payload: unknown; fetchedAt: Date } | null>;
  loadDealsFetchSnapshots: () => Promise<Array<{ currency: string; payload: unknown; fetchedAt: Date }>>;
}

export interface ModerationMongoModels {
  OperationJournalModel: OperationJournalModelLike;
  GuildModel: GuildSliceModel & ModerationGuildModel & GuildWriteModel;
  GuildModerationModel: GuildSliceModel;
}

export interface GatewayMongoContext extends MongoContextLike, ModerationMongoModels {
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  GuildAuditLogModel: GuildAuditLogModelLike;
  PermissionRequestModel: PermissionRequestModelLike;
  ProtectedResourceModel: ProtectedResourceModelLike;
  WebhookSnapshotModel: WebhookSnapshotModelLike;
  MassModerationModel: MassModerationModelLike;
  RaidSnapshotModel: RaidSnapshotModelLike;
  AuditEntryClaimModel: AuditEntryClaimModelLike;
  ChangeReviewModel: ChangeReviewModelLike;
  UnfinishedSanctionModel: UnfinishedSanctionModelLike;
  RaidIncidentModel: RaidIncidentModelLike;
  AdRequestModel: AdRequestModelLike;
  AdAttemptModel: AdAttemptModelLike;
  ModerationCaseModel: ModerationCaseModelLike;
  NewAccountAlertDeliveryModel: NewAccountAlertDeliveryModelLike;
}

export interface SchedulerMongoContext extends MongoContextLike, ModerationMongoModels {
  ChannelLockRecoveryModel: ChannelLockRecoveryModelLike;
  ModerationCaseModel: ModerationCaseModelLike;
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  departedGuildStore: DepartedGuildStore;
  loadSourceHealth: () => Promise<SourceHealthDoc[]>;
  loadSourceActivity: () => Promise<SourceActivities>;
  sendOperatorReport: (buildPayload: () => OperatorReportPayload) => Promise<void>;
}

export interface MongooseLike {
  connect: (uri: string, opts: { maxPoolSize: number; monitorCommands: boolean }) => Promise<unknown>;
  connection: {
    getClient: () => MongoCommandEvents;
    db?: BackupSource | undefined;
    readyState: number;
    close: () => Promise<void>;
    on: {
      (event: "connected" | "disconnected" | "reconnected", listener: () => void): void;
      (event: "error", listener: (err: unknown) => void): void;
    };
  };
}

interface CryptoLike {
  randomBytes: (size: number) => Buffer;
  timingSafeEqual: (a: Buffer, b: Buffer) => boolean;
}

interface PerformanceLike {
  now: () => number;
}

export interface DiscordClientLike extends LifecycleEventClient, Pick<OutboxDiscordClient, "users"> {
  channels: { fetch: (channelId: string, options?: { force: boolean }) => Promise<LifecycleDiscordChannel | null> | LifecycleDiscordChannel | null };
  guilds?: { fetch?: (guildId: string) => Promise<unknown>; cache: { values: () => IterableIterator<{ id: string; bans?: { fetch?: (options: { user: string; force: boolean }) => Promise<{ reason?: string | null }>; remove: (userId: string, reason?: string) => Promise<unknown> }; members: { fetch: () => Promise<{ values: () => IterableIterator<{ id: string; communicationDisabledUntil?: Date | null }> }> } }> } };
  emit?: (event: string, ...args: readonly unknown[]) => boolean;
  login: (token: string) => Promise<unknown>;
  destroy: () => void | Promise<void>;
  isReady: () => boolean;
}

export interface RuntimePorts {
  mongo: MongoPorts;
  sources: SourcePorts;
}

export interface SharedRuntimeDeps {
  mongoose: MongooseLike;
  crypto: CryptoLike;
  Client: new (opts: { intents: number[]; partials?: number[]; allowedMentions?: { parse: [] } }) => DiscordClientLike;
  GatewayIntentBits: typeof import("discord.js").GatewayIntentBits;
  Partials: typeof import("discord.js").Partials;
  loadConfig: (configPath: string) => ConfigLoadResult;
  createMetrics: () => BotMetrics;
  createRateLimiter: (env: RuntimeEnv, metrics: HttpServerMetricRecorder) => RateLimiter;
  createHousekeeping: (opts: CreateHousekeepingDeps) => HousekeepingController;
  ports: RuntimePorts;
  createHttpServer: (opts: CreateHttpServerDeps) => HttpServerLike;
  registerDiscordEvents: (opts: RegisterDiscordEventsDeps) => void;
  registerMongoEvents: (opts: RegisterMongoEventsDeps) => void;
  createShutdownController: (opts: CreateShutdownControllerDeps) => ShutdownController;
  errorMessage: (err: unknown) => string;
  errorDetail: (err: unknown) => string;
  redis: RedisRuntime;
  mongo: MongoContextLike & ModerationMongoModels;
  commands: CommandRuntime;
  scrapers: ScraperRuntime;
  recoverOperationJournal: () => Promise<{ recovered: number; failed: number }>;
  startOperationJournalRecovery: () => void;
  stopOperationJournalRecovery: () => Promise<void>;
}

export interface GatewayCapabilities {
  raidIntervention: RaidInterventionSeam;
  mongo: GatewayMongoContext;
}

export interface SchedulerCapabilities {
  performance: PerformanceLike;
  createCronController: (opts: CreateCronControllerDeps) => CronController;
  createOutboxWorker: (opts: CreateOutboxWorkerDeps) => OutboxWorker;
  mongo: SchedulerMongoContext;
  commands: SchedulerCommandRuntime;
}

export type WebRuntimeDeps = SharedRuntimeDeps & GatewayCapabilities & { role: "web" };
export type WorkerRuntimeDeps = SharedRuntimeDeps & SchedulerCapabilities & { role: "worker" };
export type CombinedRuntimeDeps = SharedRuntimeDeps & GatewayCapabilities & SchedulerCapabilities & { role: "all" };
export type AppRuntimeDeps = WebRuntimeDeps | WorkerRuntimeDeps | CombinedRuntimeDeps;

export interface RuntimeServices {
  client: DiscordClientLike;
  metrics: BotMetrics;
  recorders: MetricRecorders;
  contentInspection: UntrustedContentInspection;
  lifecycle: LifecycleState;
  ingress: IngressActivityTracker;
  rateLimiter: RateLimiter;
  config: BotConfig;
  games: readonly GameConfig[];
}

export interface Schedulers {
  cronController: CronController;
  outboxWorker: OutboxWorker;
}

export interface AppRuntime {
  start: () => Promise<void>;
  registerProcessHandlers: () => void;
  cronController: CronController | null;
  outboxWorker: OutboxWorker | null;
  httpServer: HttpServerLike;
  metrics: BotMetrics;
}
