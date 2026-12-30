import { pickDeclaredKeys } from "../../shared/dependencyKeyContract.js";
import { callMethod, hasMethod } from "../../shared/objectMethods.js";
import crypto from "crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  PermissionsBitField,
  REST,
  Routes,
  SlashCommandBuilder
} from "discord.js";

import type { SourceRegistryApi } from "../../sources/sourceRegistry.js";
import type { RedisRuntime } from "../../infra/redis/redisClient.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { MongoContext } from "../../infra/mongo/mongoContext.js";
import { runConcurrent } from "../../shared/concurrentWork.js";
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES, formatPrice, getCurrencyConfig } from "../../shared/domain.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { decodePendingDiscountSnapshot, decodeUpdateFetchSnapshot } from "../../sources/fetchSnapshotDecoding.js";
import type { AdminAlerts } from "../admin-alerts/adminAlerts.js";
import type { RaidInterventionSeam } from "../anti-raid/antiRaidInterventionSeam.js";
import type { RedisCache } from "../../infra/redis/redisCache.js";

export interface CommandRuntimeInput {
  logger: LoggerFunction;
  env: RuntimeEnv;
  mongo: Omit<MongoContext, "migrations" | "locks" | "alerts">;
  raidIntervention: Pick<RaidInterventionSeam, "run" | "captureBaseline" | "captureWebhookBaseline">;
  sources: SourceRegistryApi;
  redis: RedisRuntime;
  redisCache: Pick<RedisCache, "getJson" | "setJson">;
  adminAlert: AdminAlerts["adminAlert"];
}

export type DiscordRuntimeBindings = {
  crypto: typeof crypto;
  EmbedBuilder: typeof EmbedBuilder;
  ActionRowBuilder: typeof ActionRowBuilder;
  ButtonBuilder: typeof ButtonBuilder;
  ButtonStyle: typeof ButtonStyle;
  ComponentType: typeof ComponentType;
  MessageFlags: typeof MessageFlags;
  PermissionsBitField: typeof PermissionsBitField;
  SlashCommandBuilder: typeof SlashCommandBuilder;
  Routes: typeof Routes;
  REST: typeof REST;
};

type PermissionAwareInteraction = {
  guild?: {
    id?: unknown;
    members?: { me?: unknown };
    channels?: {
      cache?: { get(channelId: string): unknown };
      fetch?(channelId: string): Promise<unknown>;
    };
  } | null;
};

interface ChannelPermissions {
  viewChannel: boolean;
  sendMessages: boolean;
  embedLinks: boolean;
  readMessageHistory: boolean;
}

const COMMAND_MONGO_SERVICES = [
  "transactionRunner", "withMongoRetry",
  "getGuildSettings", "guildLanguages", "getGuildCacheSize",
  "saveFetchSnapshot", "loadFetchSnapshot", "loadDealsFetchSnapshots", "loadSourceHealth", "loadSourceActivity",
  "getOutboxPaused", "getSystemTimes", "saveSystemTime"
] as const;

const COMMAND_SOURCE_SERVICES = [
  "MAX_DEALS", "FETCH_CONCURRENCY",
  "truncate", "safeCheerioLoad", "httpReq",
  "fetchDeals", "fetchSteamAppPrices", "getLatestForAllGames", "executeFetchWithCircuitBreaker",
  "fetchSteamCurrentPlayers", "fetchSteamLatestUpdateSize", "findSteamGame", "fetchSteamPriceDetails",
  "enrichDealData", "fetchSteamReviewData", "extractSteamOfferEndDate",
  "fetchGameDlcs", "fetchServerStatus", "resolveYouTubeChannel", "fetchYouTubeFeed", "fetchYouTubeVideoMetadata",
  "dealHash"
] as const;

type CommandMongoDependencies = ReturnType<typeof selectCommandMongoDependencies>;
type CommandSourceDependencies = Pick<SourceRegistryApi, typeof COMMAND_SOURCE_SERVICES[number]>;
type CommandPlatformDependencies = ReturnType<typeof createCommandPlatform>;

export interface CommandRuntimeDependencies {
  discord: DiscordRuntimeBindings;
  mongo: CommandMongoDependencies;
  sources: CommandSourceDependencies;
  platform: CommandPlatformDependencies;
}

function createDiscordRuntimeBindings(): DiscordRuntimeBindings {
  return {
    crypto,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ComponentType,
    MessageFlags,
    PermissionsBitField,
    SlashCommandBuilder,
    Routes,
    REST
  };
}

async function resolvePermissionsFor(interaction: PermissionAwareInteraction, channelId: string): Promise<{ has(flag: unknown): boolean } | null> {
  try {
    const guild = interaction.guild;
    const me = guild?.members?.me;
    if (!me || !guild?.channels) return null;
    const cached = guild.channels.cache?.get(channelId);
    const fetched = typeof guild.channels.fetch === "function"
      ? await guild.channels.fetch(channelId).catch(() => null)
      : null;
    const channel = cached ?? fetched;
    if (!hasMethod(channel, "permissionsFor")) return null;
    if (hasMethod(channel, "isTextBased") && callMethod(channel, "isTextBased") !== true) return null;
    const permissions = callMethod(channel, "permissionsFor", me);
    return hasMethod(permissions, "has") ? { has: flag => callMethod(permissions, "has", flag) === true } : null;
  } catch {
    return null;
  }
}

export async function checkChannelPermissions(interaction: PermissionAwareInteraction, channelId: string): Promise<ChannelPermissions | null> {
  const perms = await resolvePermissionsFor(interaction, channelId);
  if (!perms) return null;
  return {
    viewChannel: perms.has(PermissionsBitField.Flags.ViewChannel),
    sendMessages: perms.has(PermissionsBitField.Flags.SendMessages),
    embedLinks: perms.has(PermissionsBitField.Flags.EmbedLinks),
    readMessageHistory: perms.has(PermissionsBitField.Flags.ReadMessageHistory)
  };
}

export function selectCommandMongoDependencies({ collections, stores, connection, guildCache, snapshots, sources, systemState }: CommandRuntimeInput["mongo"]) {
  const services = { ...stores, ...connection, ...guildCache, ...snapshots, ...sources, ...systemState };
  return { ...collections, ...pickDeclaredKeys(services, COMMAND_MONGO_SERVICES) };
}

function createCommandPlatform({ logger, env, redis, redisCache, adminAlert, raidIntervention }: CommandRuntimeInput) {
  return {
    logger,
    env,
    checkChannelPermissions,
    redis,
    redisCache,
    adminAlert,
    DEFAULT_CURRENCY,
    SUPPORTED_CURRENCIES,
    getCurrencyConfig,
    formatPrice,
    runConcurrent,
    decodeUpdateFetchSnapshot,
    decodePendingDiscountSnapshot,
    runRaidIntervention: raidIntervention.run,
    captureRaidBaseline: raidIntervention.captureBaseline,
    captureWebhookBaseline: raidIntervention.captureWebhookBaseline
  };
}

export function createCommandRuntimeDependencies(input: CommandRuntimeInput): CommandRuntimeDependencies {
  return {
    discord: createDiscordRuntimeBindings(),
    mongo: selectCommandMongoDependencies(input.mongo),
    sources: pickDeclaredKeys(input.sources, COMMAND_SOURCE_SERVICES),
    platform: createCommandPlatform(input)
  };
}
