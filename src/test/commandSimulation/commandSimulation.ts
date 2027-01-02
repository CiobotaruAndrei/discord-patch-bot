import { callNow } from "../callNow.js";
import { Client, Partials, Status } from "discord.js";
import { mock } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import mongoose from "mongoose";

import { deliverEventsInGuildLanguage } from "../../app/runtime/guildLanguageEvents.js";
import { isAdminProtectedCommand } from "../../features/admin-access/adminAccessResolver.js";
import { handledCommandErrorOf } from "../../features/admin-access/commandOutcome.js";
import { timeNow } from "../../shared/clock.js";
import { jsonRecord, recordOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import { createSimulatedStructure, type SimulatedStructure } from "./simulatedStructure.js";
import { createSimulatedDiscordApi, type DiscordActivity, type RecordedMessage, type SimulatedFailure } from "./simulatedDiscordApi.js";
import { trackCollectorWork } from "./collectorWork.js";
import { runCronJobs, startCronJobs } from "../../app/scheduler/cronJobRunner.js";
import { refuseInternet, startSimulatedAttachment } from "./localNetwork.js";
import { visibleTexts } from "./discordPayloadLimits.js";
import { createSimulatedMessages, type SimulatedMessages } from "./simulatedMessages.js";
import { SIMULATED_IDS, createSimulatedGuild, simulatedUser, type SimulatedGuild } from "./simulatedGuild.js";
import { accelerateTime, startSimulatedProtections, type SimulatedProtections } from "./simulatedProtections.js";
import { neverAnswered, processStopped, runUntilStopped } from "./simulatedProcess.js";
import type { SourceRegistryApi } from "../../sources/sourceRegistryFactory.js";
import type { SourceCondition } from "./simulatedSources.js";
import { noResolvedOptions, optionDefinition, type OptionDefinition, type ResolvedOptions } from "./optionValues.js";
import { requiredNumber, requiredText } from "../requiredValues.js";
import { errorMessage } from "../../shared/errors.js";

type Payload = Record<string, unknown>;

export interface SimulatedCommand {
  path: string;
  name: string;
  group: string | null;
  subcommand: string | null;
  options: readonly OptionDefinition[];
  adminOnly: boolean;
}

export interface SimulatedRun {
  activity: DiscordActivity;
  problems: string[];
  failure: string | null;
  refusal: string | null;
  logged: string[];
  texts: string[];
  replies: string[];
}

type OptionChooser = (option: OptionDefinition, resolved: ResolvedOptions) => string | number | boolean | undefined;

interface RunOptions {
  by?: string;
  privately?: boolean;
}

export interface CommandSimulation {
  commands: readonly SimulatedCommand[];
  guild: SimulatedGuild;
  structure: SimulatedStructure;
  messages: SimulatedMessages;
  protections: SimulatedProtections | null;
  logged: readonly string[];
  startRecording: () => DiscordActivity;
  run: (command: SimulatedCommand, choose: OptionChooser, options?: RunOptions) => Promise<SimulatedRun>;
  press: (component: Payload, shownIn: RecordedMessage, options?: RunOptions) => Promise<SimulatedRun>;
  runPeriodicChecks: (shouldAbort?: () => boolean) => Promise<Pick<SimulatedRun, "activity" | "problems" | "logged">>;
  passTime: (milliseconds: number) => void;
  sweepModeration: () => Promise<void>;
  stopDuring: (changes: number, work: () => Promise<unknown>) => Promise<boolean>;
  bannedUsers: () => readonly string[];
  delayAnswers: (choose: () => number) => void;
  failRequests: (choose: ((path: string) => SimulatedFailure | null) | null) => void;
  forgetCachedSettings: () => void;
  close: () => Promise<void>;
}

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const DISCORD_EPOCH_MS = 1_420_070_400_000;
const EPHEMERAL = 64;
const TIMEOUT_MS = 15_000;
const LEASE_ENDS_MS = 2 * 60_000;
const BUTTON_TIMEOUT_MS = 2_000;
const SETTLE_MS = 5;
const SUBCOMMAND = 1;
const SUBCOMMAND_GROUP = 2;
const PRESS = 3;
const CHANNEL_SELECT = 8;
const ROLE_SELECT = 6;
const TEXT_SELECT = 3;
const REPORTED_LEVELS = new Set(["ERROR", "WARN"]);

function listCommands(definitions: readonly unknown[]): SimulatedCommand[] {
  const leaf = (name: string, group: string | null, subcommand: string | null, options: unknown): SimulatedCommand => ({
    path: [name, group, subcommand].filter(Boolean).join(" "), name, group, subcommand,
    options: recordsIn(options).map(optionDefinition),
    adminOnly: isAdminProtectedCommand({
      commandName: name, isChatInputCommand: () => true, options: { getSubcommandGroup: () => group, getSubcommand: () => subcommand ?? "" }
    })
  });
  return definitions.map(recordOf).flatMap(definition => {
    const name = textOf(definition.name);
    const options = recordsIn(definition.options);
    const nested = options.filter(option => option.type === SUBCOMMAND || option.type === SUBCOMMAND_GROUP);
    if (nested.length === 0) return [leaf(name, null, null, options)];
    return nested.flatMap(option => option.type === SUBCOMMAND
      ? [leaf(name, null, textOf(option.name), option.options)]
      : recordsIn(option.options).map(inner => leaf(name, textOf(option.name), textOf(inner.name), inner.options)));
  });
}

function textsOf(messages: readonly RecordedMessage[]): string[] {
  return messages.flatMap(({ message }) => visibleTexts(message));
}

export async function mongoIsReachable(dbName: string): Promise<boolean> {
  mongoose.set("updatePipeline", true);
  mongoose.set("strict", "throw");
  mongoose.set("strictQuery", "throw");
  return mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName }).then(() => true, () => false);
}

interface SimulationOptions {
  withProtections?: boolean;
  acceleratedTime?: boolean;
  adaptSources?: (sources: SourceRegistryApi) => SourceRegistryApi;
}

export async function startCommandSimulation(sources: SourceCondition = "working", options: SimulationOptions = {}): Promise<CommandSimulation> {
  return createSimulation(sources, options).catch(async (error: unknown) => {
    await mongoose.disconnect();
    throw error;
  });
}

async function createSimulation(sources: SourceCondition, { withProtections = false, acceleratedTime = withProtections, adaptSources = sources => sources }: SimulationOptions): Promise<CommandSimulation> {
  process.env.MONGO_URI ||= MONGO_URI;
  process.env.DISCORD_TOKEN ||= "test_discord_token";
  process.env.DISCORD_CLIENT_ID ||= SIMULATED_IDS.bot;
  process.env.METRICS_PUBLIC ||= "true";
  process.env.USER_COMMAND_COOLDOWN_MS = "0";
  process.env.LOG_FORMAT = "json";

  const logged: string[] = [];
  const keepLog = (line: unknown): void => {
    const entry = typeof line === "string" && line.startsWith("{") ? jsonRecord(line) : { level: "ERROR", message: line };
    if (REPORTED_LEVELS.has(textOf(entry.level))) logged.push(`${requiredText(entry.level)} ${requiredText(entry.context)}: ${requiredText(entry.message)} ${JSON.stringify(entry.meta ?? "").slice(0, 600)}`);
  };
  for (const method of ["log", "info", "warn", "error"] as const) mock.method(console, method, keepLog);

  const attachment = sources === "live" ? null : await startSimulatedAttachment();
  if (attachment) refuseInternet([new URL(MONGO_URI).hostname], problem => { logged.push(problem); });

  const passTime = acceleratedTime ? accelerateTime() : null;
  const { adminAlerts, commandRuntimeInput, mongoContext, raidIntervention, runtimeMongo } = await import("../../app/runtimeComposition.js");
  const { default: commandRegistry } = await import("../../features/command-registry/commandRegistry.js");
  const { loadConfig } = await import("../../config/configLoader.js");
  const { createSimulatedSources } = await import("./simulatedSources.js");
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map(model => model.createIndexes()));

  let sequence = 910_000_000_000_000_000n;
  const nextId = (): string => String((BigInt(timeNow() - DISCORD_EPOCH_MS) << 22n) + (++sequence % 4_000_000n));
  const guild = createSimulatedGuild();
  const structure = createSimulatedStructure(guild, nextId);
  const messages = createSimulatedMessages(guild);
  const api = createSimulatedDiscordApi(guild, structure, messages, nextId);
  const client = new Client({
    intents: [1, 2, 4, 512, 32768], partials: [Partials.Message], allowedMentions: { parse: [] },
    rest: { makeRequest: api.makeRequest, offset: 0, globalRequestsPerSecond: 100_000 }
  });
  client.token = "simulare";
  client.rest.setToken("simulare");
  deliverEventsInGuildLanguage(client, mongoContext.guildCache.guildLanguages);

  const shard = {
    id: 0, status: Status.Ready, checkReady: () => undefined,
    send: (packet: unknown) => {
      const { nonce } = recordOf(recordOf(packet).d);
      setImmediate(() => receive("GUILD_MEMBERS_CHUNK", { guild_id: SIMULATED_IDS.guild, members: guild.members, chunk_index: 0, chunk_count: 1, nonce }));
    }
  };
  const receive = (type: string, data: Payload): void => { callNow(client.ws, "handlePacket", { t: type, d: data }, shard); };
  callNow(client.ws.shards, "set", shard.id, shard);
  receive("READY", { user: { ...guild.members.find(member => member.user.id === SIMULATED_IDS.bot)?.user }, guilds: [guild.payload()], application: { id: SIMULATED_IDS.bot, flags: 0 } });
  callNow(client.ws, "triggerClientReady");
  structure.connect(receive);
  messages.connect(receive);

  adminAlerts.setAdminAlertDiscordClient(client);
  const protections = withProtections && passTime
    ? await startSimulatedProtections(client, runtimeMongo, raidIntervention, commandRuntimeInput.sources, structure, passTime, api) : null;
  const interventions = protections ? raidIntervention : { captureBaseline: async () => true, captureWebhookBaseline: async () => true, run: async () => true };
  const startCommands = () => commandRegistry.createCommandRegistry({
    ...commandRuntimeInput,
    sources: adaptSources(createSimulatedSources(commandRuntimeInput.sources, sources)),
    raidIntervention: interventions
  });
  let registry = startCommands();
  const { createUnfinishedCommandsRuntime } = await import("../../app/runtime/unfinishedCommandsRuntime.js");
  const { createExpiredBanRuntime } = await import("../../features/moderation/expiredBanRuntime.js");
  const { createModerationLifecycleRuntime } = await import("../../features/moderation/moderationLifecycleRuntime.js");
  const { createModerationStore } = await import("../../features/moderation/moderationStore.js");
  const settleUnfinishedCommands = createUnfinishedCommandsRuntime({ mongo: runtimeMongo, client });
  const expiredBans = createExpiredBanRuntime(runtimeMongo);
  const moderationLifecycle = createModerationLifecycleRuntime(createModerationStore(runtimeMongo.GuildModel, runtimeMongo.GuildModerationModel), runtimeMongo.logger);
  const { games } = await loadConfig();
  const collectorWork = trackCollectorWork();
  let handled: Promise<unknown> = Promise.resolve();
  client.on("interactionCreate", interaction => {
    if (!interaction.isModalSubmit()) handled = Promise.resolve(registry.handleInteraction(interaction, games));
  });

  function interactionPayload(data: Payload, { by = SIMULATED_IDS.owner, privately = false }: RunOptions): Payload {
    const present = guild.members.find(candidate => candidate.user.id === by);
    const member = present ?? guild.members[0];
    const place = privately ? { user: present?.user ?? simulatedUser(by, "plecat") } : { guild_id: SIMULATED_IDS.guild, member, guild_locale: "ro" };
    return {
      id: nextId(), application_id: SIMULATED_IDS.bot, token: `simulare${nextId()}`, version: 1, channel_id: SIMULATED_IDS.channel,
      channel: guild.channels.find(channel => channel.id === SIMULATED_IDS.channel), locale: "ro", entitlements: [], authorizing_integration_owners: {}, app_permissions: "8", ...place, ...data
    };
  }

  function submitOpenModals(activity: DiscordActivity, options: RunOptions): void {
    for (const modal of activity.modals.splice(0)) {
      const components = recordsIn(modal.components).map(row => ({
        type: 1, components: recordsIn(row.components).map(input => ({ type: 4, custom_id: input.custom_id, value: textOf(input.value) || "text de proba" }))
      }));
      receive("INTERACTION_CREATE", interactionPayload({ type: 5, data: { custom_id: modal.custom_id, components } }, options));
    }
  }

  async function interact(data: Payload, options: RunOptions): Promise<SimulatedRun> {
    const activity = api.startRecording();
    logged.length = 0;
    const problems: string[] = [];
    let failure: string | null = null;
    let refusal: string | null = null;
    handled = Promise.resolve();
    receive("INTERACTION_CREATE", interactionPayload(data, options));
    const work = handled;
    const modalWatch = setInterval(() => {
      if (processStopped()) clearInterval(modalWatch);
      else submitOpenModals(activity, options);
    }, 5);
    let deadline: NodeJS.Timeout | undefined;
    try {
      const tooLong = new Promise<never>((_resolve, reject) => {
        deadline = setTimeout(() => reject(new Error("comanda nu s-a terminat")), TIMEOUT_MS);
      });
      const unfinished = handledCommandErrorOf(await Promise.race([work, tooLong]));
      if (unfinished?.refused) refusal = unfinished.reason;
      else failure = unfinished?.reason ?? null;
      for (const startedAt = performance.now(); activity.acknowledgements.length === 0 && performance.now() - startedAt < BUTTON_TIMEOUT_MS;) await delay(SETTLE_MS);
      await Promise.race([collectorWork.settled(), tooLong]);
    } catch (error: unknown) {
      if (processStopped()) return neverAnswered();
      problems.push(`exceptie: ${error instanceof Error ? error.stack ?? error.message : errorMessage(error)}`);
    } finally {
      clearInterval(modalWatch);
      clearTimeout(deadline);
    }
    if (activity.acknowledgements.length === 0) problems.push("comanda nu a raspuns");
    problems.push(...activity.problems);
    return { activity, problems, failure, refusal, logged: [...logged], texts: textsOf(activity.messages), replies: textsOf(activity.messages.filter(({ sentToChannel }) => !sentToChannel)) };
  }

  return {
    commands: listCommands(registry.buildSlashCommandDefinitions()),
    guild,
    structure,
    messages,
    protections,
    logged,
    startRecording() {
      logged.length = 0;
      return api.startRecording();
    },
    failRequests: api.failRequests,
    async run(command, choose, options = {}) {
      const resolved = noResolvedOptions(attachment?.url);
      const values = command.options.flatMap(option => {
        const value = choose(option, resolved);
        return value === undefined ? [] : [{ name: option.name, type: option.type, value }];
      });
      const inSubcommand = command.subcommand ? [{ name: command.subcommand, type: SUBCOMMAND, options: values }] : values;
      const nested = command.group ? [{ name: command.group, type: SUBCOMMAND_GROUP, options: inSubcommand }] : inSubcommand;
      const run = await interact({ type: 2, data: { id: nextId(), name: command.name, type: 1, options: nested, resolved } }, options);
      const hidden = requiredNumber(recordOf(run.activity.acknowledgements[0]?.data).flags ?? 0) & EPHEMERAL;
      if (command.adminOnly && !hidden) run.problems.push("raspunsul unei comenzi de administrare este vizibil tuturor");
      return run;
    },
    press(component, shownIn, options = {}) {
      const kind = requiredNumber(component.type);
      const values = kind === TEXT_SELECT ? [recordOf(recordsIn(component.options)[0]).value]
        : kind === CHANNEL_SELECT ? [SIMULATED_IDS.channel] : kind === ROLE_SELECT ? [SIMULATED_IDS.role] : undefined;
      const resolved = kind === CHANNEL_SELECT ? { channels: { [SIMULATED_IDS.channel]: guild.channels[0] } }
        : kind === ROLE_SELECT ? { roles: { [SIMULATED_IDS.role]: guild.roles[1] } } : undefined;
      return interact({
        type: PRESS, message: api.messagePayload(shownIn.message, shownIn.id),
        data: { component_type: kind, custom_id: component.custom_id, ...(values ? { values } : {}), ...(resolved ? { resolved } : {}) }
      }, options);
    },
    passTime: milliseconds => { passTime?.(milliseconds); },
    async sweepModeration() {
      logged.length = 0;
      await settleUnfinishedCommands();
      await expiredBans.liftExpired(client);
      await moderationLifecycle.cleanupExpired();
      await moderationLifecycle.reconcileClient(client);
    },
    async stopDuring(changes, work) {
      const stopped = await runUntilStopped(changes, work);
      if (!stopped) return false;
      handled = Promise.resolve();
      client.rest.handlers.clear();
      collectorWork.forget();
      registry = startCommands();
      await protections?.replaceStopped();
      mongoContext.guildCache.invalidateGuildCache(SIMULATED_IDS.guild);
      passTime?.(LEASE_ENDS_MS);
      return true;
    },
    bannedUsers: api.bannedUsers,
    delayAnswers: api.delayAnswers,
    forgetCachedSettings: () => { mongoContext.guildCache.invalidateGuildCache(SIMULATED_IDS.guild); },
    async runPeriodicChecks(shouldAbort = () => false) {
      const activity = api.startRecording();
      logged.length = 0;
      const problems: string[] = [];
      const keepFailure = (label: string, error: unknown): void => {
        problems.push(`${label}: ${error instanceof Error ? error.stack ?? error.message : errorMessage(error)}`);
      };
      const jobs = startCronJobs(registry.periodicChecks, check => check.run({ client, games, shouldAbort }));
      for (const { label, reason } of await runCronJobs(jobs)) keepFailure(label, reason);
      await Promise.resolve().then(() => registry.drainOutbox(client, shouldAbort)).catch((error: unknown) => keepFailure("drainOutbox", error));
      return { activity, problems: [...problems, ...activity.problems], logged: [...logged] };
    },
    async close() {
      await protections?.finished();
      await client.destroy();
      attachment?.close();
      await collectorWork.settled();
      mock.restoreAll();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  };
}
