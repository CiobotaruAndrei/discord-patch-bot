import { createFailureLog, type FailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { BotRole } from "../../shared/botRole.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { CommandMetricRecorder, SecurityMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type { LifecycleDiscordChannel, LifecycleDiscordGuild, LifecycleDiscordInteraction, LifecycleEventClient } from "./lifecycleContracts.js";
import { createGuildEventFeed } from "./guildEventFeed.js";
import type { AdminAlert, GatewayEventContext, GatewayEventModule } from "./gatewayEvents/gatewayEventModule.js";
import { createIncomingMessageFeed } from "./incomingMessageFeed.js";
import type { ModerationLifecycleGatewayRuntime } from "./lifecycleContracts.js";
import { handledCommandErrorOf } from "../../features/admin-access/commandOutcome.js";
import { createGuildOnboarding } from "./guildOnboarding.js";
import type { IngressActivityTracker } from "./ingressActivityTracker.js";
import { roleRunsSchedulers, roleRunsInteractions } from "../../shared/botRole.js";
import { deliverAuditEntry } from "../../shared/auditLogReading.js";
import { msg, translated } from "../../shared/language/botLanguage.js";

type ErrorFormatter = (err: unknown) => string;

interface CommandsLike {
  registerSlashCommands(token: string, clientId: string): Promise<unknown>;
  handleInteraction(interaction: LifecycleDiscordInteraction, games: readonly GameConfig[]): Promise<unknown> | unknown;
  canSendEmbeds(channel: LifecycleDiscordChannel, botId: string): boolean;
}

interface CryptoLike {
  randomBytes(size: number): Buffer;
}

interface RequestContextLike {
  run<T>(store: { requestId: string }, callback: () => T): T;
}

interface RegisterDiscordEventsDeps {
  client: LifecycleEventClient;
  logger: LoggerFunction;
  commands: CommandsLike;
  metrics: { security: SecurityMetricRecorder; command: CommandMetricRecorder };
  env: RuntimeEnv;
  adminAlert: AdminAlert;
  requestContext: RequestContextLike;
  games: readonly GameConfig[];
  crypto: CryptoLike;
  errorMessage: ErrorFormatter;
  errorDetail: ErrorFormatter;
  startHousekeeping?: () => void;
  scheduleNextCron?: () => void;
  startOutboxWorker?: () => void;
  role?: BotRole;
  moderationLifecycleRuntime?: ModerationLifecycleGatewayRuntime;
  eventModules?: readonly GatewayEventModule[];
  ingress?: IngressActivityTracker;
  isShuttingDown?: () => boolean;
}

interface MongoConnectionLike {
  on(event: "connected" | "disconnected" | "reconnected", listener: () => unknown): unknown;
  on(event: "error", listener: (err: unknown) => unknown): unknown;
}

interface MongooseLike {
  connection: MongoConnectionLike;
}

interface RegisterMongoEventsDeps {
  mongoose: MongooseLike;
  logger: LoggerFunction;
  errorMessage: ErrorFormatter;
}

const EPHEMERAL_MESSAGE_FLAG = 64;

const INTERACTION_ERROR_MESSAGE = msg("A aparut o eroare la procesarea comenzii. Incearca din nou mai tarziu.");
const SHUTTING_DOWN_MESSAGE = msg("Botul se reporneste chiar acum, deci comanda nu a fost pornita. Incearca din nou in cateva secunde.");

async function replyInteractionError(inter: LifecycleDiscordInteraction, failures: FailureLog, content = INTERACTION_ERROR_MESSAGE): Promise<void> {
  if (typeof inter?.isRepliable !== "function" || !inter.isRepliable()) return;
  const payload = { content: translated(content), flags: EPHEMERAL_MESSAGE_FLAG };
  const send = (inter.deferred || inter.replied) && typeof inter.followUp === "function"
    ? inter.followUp(payload)
    : (typeof inter.reply === "function" ? inter.reply(payload) : Promise.resolve(undefined));
  await Promise.resolve(send).catch(failures.instead("inter.reply", null));
}

function registerDiscordEvents({
  client, logger, commands, metrics, env, adminAlert, requestContext,
  games, crypto, errorMessage, errorDetail, startHousekeeping, scheduleNextCron, startOutboxWorker, role, moderationLifecycleRuntime, eventModules,
  ingress, isShuttingDown
}: RegisterDiscordEventsDeps): void {
  const failures = createFailureLog(logger, "DISCORD");
  const track = <T>(label: string, work: Promise<T>): Promise<T> => ingress ? ingress.track(label, work) : work;
  const effectiveRole = role ?? "all";
  const runsSchedulers = roleRunsSchedulers(effectiveRole);
  const runsInteractions = roleRunsInteractions(effectiveRole);

  client.once("clientReady", async () => {
    const userTag = client.user?.tag || "unknown";
    logger("INFO", "DISCORD", `Conectat ca ${userTag} (rol: ${effectiveRole})`);
    if (runsInteractions) {
      try {
        await commands.registerSlashCommands(String(env.DISCORD_TOKEN || ""), String(env.DISCORD_CLIENT_ID || ""));
      } catch (err) {
        logger("ERROR", "DISCORD", "Esec inregistrare slash commands", errorMessage(err));
        adminAlert("slash:register-failed", "Slash commands nu au putut fi inregistrate", errorMessage(err)).catch(failures.instead("adminAlert", null));
      }
      if (moderationLifecycleRuntime) {
        try {
          await moderationLifecycleRuntime.cleanupExpired();
        } catch (err) {
          metrics.security.runtimeErrored();
          logger("ERROR", "MODERATION_LIFECYCLE", "Curatarea sanctiunilor expirate a esuat", errorDetail(err));
          adminAlert("moderation:cleanup-failed", "Curatarea sanctiunilor expirate a esuat", errorMessage(err)).catch(failures.instead("adminAlert", null));
        }
      }
    }
    if (isShuttingDown?.()) return;
    if (startHousekeeping) {
      try {
        startHousekeeping();
      } catch (err) {
        logger("ERROR", "BOOT", "startHousekeeping a esuat in handler-ul ready", errorDetail(err));
        adminAlert("boot:housekeeping", "Housekeeping nu a pornit", errorMessage(err)).catch(failures.instead("adminAlert", null));
      }
    }
    if (runsSchedulers) {
      try {
        scheduleNextCron?.();
      } catch (err) {
        logger("ERROR", "BOOT", "scheduleNextCron a esuat in handler-ul ready", errorDetail(err));
        adminAlert("boot:cron", "Cron-ul nu a putut fi programat", errorMessage(err)).catch(failures.instead("adminAlert", null));
      }
      if (startOutboxWorker) {
        try {
          startOutboxWorker();
        } catch (err) {
          logger("ERROR", "BOOT", "startOutboxWorker a esuat in handler-ul ready", errorDetail(err));
          adminAlert("boot:outbox", "Worker-ul outbox nu a putut porni", errorMessage(err)).catch(failures.instead("adminAlert", null));
        }
      }
    }
  });

  if (runsInteractions) {
    client.on("interactionCreate", (interaction) => track("interactionCreate", (async () => {
      if (isShuttingDown?.() === true) {
        await replyInteractionError(interaction, failures, SHUTTING_DOWN_MESSAGE);
        return;
      }
      const commandName = interaction.isChatInputCommand?.() === true && typeof interaction.commandName === "string"
        ? interaction.commandName
        : "";
      const startedAt = timeNow();
      try {
        const reqId = crypto.randomBytes(6).toString("hex");
        await requestContext.run({ requestId: reqId }, async () => {
          const outcome = await commands.handleInteraction(interaction, games);
          if (commandName && handledCommandErrorOf(outcome)?.refused === false) metrics.command.errored(commandName);
        });
      } catch (err) {
        if (commandName) metrics.command.errored(commandName);
        logger("ERROR", "INTERACTION", "Eroare top-level la interactionCreate", errorDetail(err));
        await replyInteractionError(interaction, failures);
      } finally {
        if (commandName) {
          metrics.command.ran(commandName, timeNow() - startedAt);
        }
      }
    })()));

    const onboarding = createGuildOnboarding({ logger, canSendEmbeds: commands.canSendEmbeds, errorMessage });
    client.on("guildCreate", (guild: LifecycleDiscordGuild) => { track("guildCreate", onboarding.handleGuildCreate(guild)).catch(failures.instead("track", null, guild.id)); });
    client.on("guildAuditLogEntryCreate", (entry: unknown, guild: unknown) => deliverAuditEntry(guild, entry));
    const context: GatewayEventContext = { guildEvents: createGuildEventFeed(client), messages: createIncomingMessageFeed(client), logger, adminAlert, security: metrics.security, errorMessage, errorDetail, track };
    for (const module of eventModules ?? []) module.register(context);
  }

  client.on("error", (err) => logger("ERROR", "DISCORD", "Eroare client Discord", errorMessage(err)));
  client.on("warn", (msg) => logger("WARN", "DISCORD", msg));
  client.on("shardError", (err) => logger("ERROR", "DISCORD", "Shard error", errorMessage(err)));
}

function registerMongoEvents({ mongoose, logger, errorMessage }: RegisterMongoEventsDeps): void {
  mongoose.connection.on("connected", () => logger("INFO", "DB", "Conectat la MongoDB"));
  mongoose.connection.on("disconnected", () => logger("WARN", "DB", "Deconectat de la MongoDB"));
  mongoose.connection.on("error", (err) => logger("ERROR", "DB", "Eroare MongoDB", errorMessage(err)));
  mongoose.connection.on("reconnected", () => logger("INFO", "DB", "Reconectat la MongoDB"));
}

export { registerDiscordEvents, registerMongoEvents };
export type { RegisterDiscordEventsDeps, RegisterMongoEventsDeps };
