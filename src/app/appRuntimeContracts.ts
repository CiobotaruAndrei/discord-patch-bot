import type { ParseEnvNumber } from "../shared/envNumberTypes.js";
import type { TextPerLanguage } from "../shared/language/botLanguage.js";
import type { MongoCommandEvents } from "../infra/mongo/commandTimings.js";
"use strict";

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
import type { OutboxDiscordClient } from "../features/notifications/outboundChannel.js";
import type { RedisRuntime } from "../infra/redis/redisClient.js";
import type { GuildSettings } from "../features/guild-config/guildSettingsTypes.js";

import type { GuildAuditLogModelLike } from "../features/admin-records/auditLogRepository.js";
import type { PermissionRequestModelLike } from "../features/command-security/permissions-and-delegation/permissionRequestRepository.js";
import type { ProtectedResourceModelLike } from "../features/command-security/guards/protectedResourceRepository.js";
import type { RaidIncidentModelLike } from "../features/command-security/anti-raid/antiRaidIncidentRepository.js";
import type { PrivateMessageClient } from "../features/personal-alerts/personalPriceAlertRuntime.js";
import type { ModerationCaseModelLike } from "../features/moderation/moderationCaseRepository.js";
import type { AdRequestModelLike, AdAttemptModelLike } from "../features/command-security/guards/adProtectionRepository.js";
import type { RaidInterventionSeam } from "../features/command-security/anti-raid/antiRaidInterventionSeam.js";
import type { ModerationGuildModel } from "../features/moderation/moderationModel.js";
import type { GuildConfigWriteModelLike } from "../features/guild-config/guildConfigRepository.js";
import type { NewAccountAlertDeliveryModelLike } from "../features/command-security/bot-and-account-security/newAccountAlertDedup.js";
import type { ChannelLockRecoveryModelLike } from "../features/command-security/guards/channelLockRecoveryRepository.js";
import type { WebhookSnapshotModelLike } from "../features/command-security/guards/webhookSnapshotRepository.js";
import type { MassModerationModelLike } from "../features/command-security/guards/massModerationRepository.js";
import type { AuditEntryClaimModelLike } from "../features/command-security/bot-and-account-security/auditEntryClaim.js";
import type { RaidSnapshotModelLike } from "../features/command-security/anti-raid/raidSnapshotRepository.js";

import type { OperatorActivityStore } from "../features/operator-report/operatorActivity.js";
import type { OperatorReportPayload } from "../features/operator-report/weeklyOperatorReport.js";
import type { SourceHealthDoc } from "../sources/sourceHealth.js";
import type { DepartedGuildStore } from "../features/guild-config/departedGuildCleanup.js";
import type { BackupSource } from "../infra/mongo/databaseBackup.js";

export interface CommandRuntime {
  cleanCache(): void;
  drainOutbox(client: OutboxDiscordClient, shouldAbort?: () => boolean): Promise<OutboxDrainResult> | OutboxDrainResult;
  getCacheSizes(): CommandCacheSizes;
  handleInteraction(interaction: LifecycleDiscordInteraction, games: readonly GameConfig[]): Promise<unknown>;
  registerSlashCommands(token: string, clientId: string): Promise<void>;
  canSendEmbeds(channel: LifecycleDiscordChannel, botId: string): boolean;
  setDealsCache(currency: string, data: DealInfo[]): void;
  setGlobalCacheTtl(ms: number): void;
  setUpdatesCache(data: FetchResult[] | null): void;
}

interface SchedulerCommandRuntime extends CommandRuntime {
  checkForUpdates(client: DiscordClientLike, games: readonly GameConfig[], shouldAbort: () => boolean): Promise<void>;
  checkForDiscounts(client: DiscordClientLike, shouldAbort: () => boolean): Promise<void>;
  checkForDlcs(client: DiscordClientLike, games: readonly GameConfig[], shouldAbort: () => boolean): Promise<void>;
  checkForFutureReleases(client: DiscordClientLike, shouldAbort: () => boolean): Promise<void>;
  checkForDailyDigests(client: DiscordClientLike, games: readonly GameConfig[], shouldAbort: () => boolean): Promise<void>;
  checkForPersonalPriceAlerts(client: DiscordClientLike, shouldAbort: () => boolean): Promise<void>;
  checkForYouTube(client: DiscordClientLike, shouldAbort: () => boolean): Promise<void>;
  refreshPlayerCountSnapshots(games: readonly GameConfig[], shouldAbort: () => boolean, client?: DiscordClientLike): Promise<unknown>;
  refreshReviewTrendSnapshots(games: readonly GameConfig[], shouldAbort: () => boolean): Promise<unknown>;
}

export interface ScraperRuntime {
  attachMetrics(metrics: BotMetrics): void;
  cleanEnrichedCache(): void;
  getEnrichedCacheSize(): number;
  httpReq(method: string, url: string, options?: HttpRequestOptions): Promise<{ data: unknown; headers?: Record<string, unknown> }>;
}

export interface HttpServerLike {
  on(event: "error", listener: (err: Error) => void): unknown;
  listen(port: number | string, callback?: () => void): unknown;
  close(callback?: (err?: Error) => void): unknown;
}

export type BootValidatedEnv = RuntimeEnv & { MONGO_URI: string; DISCORD_TOKEN: string };

interface RequestContextLike {
  run<T>(store: { requestId: string; abortSignal?: AbortSignal }, callback: () => T): T;
}

export interface MongoContextLike {
  logger: (level: string, context: string, message: string, meta?: unknown) => void;
  env: BootValidatedEnv;
  parseEnvNumber: ParseEnvNumber;
  acquireDbLock: (jobName: string, ttlMs: number) => Promise<string | null>;
  renewDbLock: (jobName: string, token: string, ttlMs: number) => Promise<boolean>;
  releaseDbLock: (jobName: string, token: string) => Promise<void>;
  activeLocks: ActiveLocks;
  waitForMongoReady: (timeoutMs: number) => Promise<boolean>;
  cleanGuildCache: () => void;
  getGuildCacheSize: () => number;
  adminAlert: (kind: string, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string) => Promise<boolean>;
  guildSettingsBus: GuildSettingsEventBus;
  operatorActivity: OperatorActivityStore;
  setAdminAlertDiscordClient(client: DiscordClientLike | null): void;
  getOutboxPaused: () => Promise<boolean>;
  runMigrations: (logger: MongoContextLike["logger"]) => Promise<{ applied: number[] }>;
  requestContext: RequestContextLike;
  loadFetchSnapshot: (id: string) => Promise<{ payload: unknown; fetchedAt: Date } | null>;
  loadDealsFetchSnapshots: () => Promise<Array<{ currency: string; payload: unknown; fetchedAt: Date }>>;
}

export interface ModerationMongoModels {
  GuildModel: ModerationGuildModel & GuildConfigWriteModelLike;
  GuildModerationModel: ModerationGuildModel;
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
  GuildSecurityModel: { updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown> };
  RaidIncidentModel: RaidIncidentModelLike;
  AdRequestModel: AdRequestModelLike;
  AdAttemptModel: AdAttemptModelLike;
  ModerationCaseModel: ModerationCaseModelLike;
  raidIntervention: RaidInterventionSeam;
  NewAccountAlertDeliveryModel: NewAccountAlertDeliveryModelLike;
}

export interface SchedulerMongoContext extends MongoContextLike, ModerationMongoModels {
  ChannelLockRecoveryModel: ChannelLockRecoveryModelLike;
  ModerationCaseModel: ModerationCaseModelLike;
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  departedGuildStore: DepartedGuildStore;
  loadSourceHealth(): Promise<SourceHealthDoc[]>;
  sendOperatorReport(buildPayload: () => OperatorReportPayload): Promise<void>;
}



export interface MongooseLike {
  connect(uri: string, opts: { maxPoolSize: number; monitorCommands: boolean }): Promise<unknown>;
  connection: {
    getClient(): MongoCommandEvents;
    db?: BackupSource;
    readyState: number;
    close(): Promise<void>;
    on(event: "connected" | "disconnected" | "reconnected", listener: () => unknown): unknown;
    on(event: "error", listener: (err: unknown) => unknown): unknown;
  };
}

interface CryptoLike {
  randomBytes(size: number): Buffer;
  timingSafeEqual(a: Buffer, b: Buffer): boolean;
}

interface PerformanceLike {
  now(): number;
}

export interface DiscordClientLike extends LifecycleEventClient, PrivateMessageClient {
  channels: { fetch(channelId: string): Promise<LifecycleDiscordChannel | null> | LifecycleDiscordChannel | null };
  guilds?: { fetch?(guildId: string): Promise<unknown>; cache: { values(): IterableIterator<{ id: string; bans?: { fetch?(options: { user: string; force: boolean }): Promise<{ reason?: string | null }>; remove(userId: string, reason?: string): Promise<unknown> }; members: { fetch(): Promise<{ values(): IterableIterator<{ id: string; communicationDisabledUntil?: Date | null }> }> } }> } };
  emit?(event: string, ...args: readonly unknown[]): boolean;
  login(token: string): Promise<unknown>;
  destroy(): void | Promise<void>;
  isReady(): boolean;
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
  loadConfig: () => ConfigLoadResult;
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
  recoverOperationJournal?: () => Promise<{ recovered: number; failed: number }>;
  startOperationJournalRecovery?: () => void;
  stopOperationJournalRecovery?: () => Promise<void>;
}

export interface GatewayCapabilities {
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
  lifecycle: LifecycleState;
  ingress: IngressActivityTracker;
  rateLimiter: RateLimiter;
  config: BotConfig;
  games: readonly GameConfig[];
}

export interface Schedulers {
  cronController: CronController;
  outboxWorker: OutboxWorker;
  outboxEnabled: boolean;
}

export interface AppRuntime {
  start(): Promise<void>;
  stop(signal: string, exitCode?: number): Promise<void>;
  registerProcessHandlers(): void;
  cronController: CronController | null;
  outboxWorker: OutboxWorker | null;
  httpServer: HttpServerLike;
  metrics: BotMetrics;
}
