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
import type { AdminAlerts } from "../admin-alerts/adminAlerts.js";
import type { RedisCache } from "../../infra/redis/redisCache.js";

type MongoContextExports = typeof import("../../infra/mongo/mongoContext.js")["default"];

export interface CommandRuntimeInput {
  mongo: MongoContextExports;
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

type CommandMongoKey =
  | "logger" | "env" | "DEFAULT_CURRENCY" | "SUPPORTED_CURRENCIES" | "getCurrencyConfig" | "formatPrice"
  | "getGuildSettings" | "guildLanguages" | "getGuildCacheSize" | "withMongoRetry"
  | "saveFetchSnapshot" | "loadFetchSnapshot" | "loadDealsFetchSnapshots" | "loadSourceHealth" | "loadSourceActivity"
  | "getOutboxPaused" | "getSystemTimes" | "saveSystemTime"
  | "decodeUpdateFetchSnapshot" | "decodePendingDiscountSnapshot"
  | "runRaidIntervention" | "captureRaidBaseline" | "captureWebhookBaseline"
  | "transactionRunner" | "runConcurrent";

type CommandSourceKey =
  | "MAX_DEALS" | "FETCH_CONCURRENCY"
  | "truncate" | "safeCheerioLoad" | "httpReq"
  | "fetchDeals" | "fetchSteamAppPrices" | "getLatestForAllGames" | "executeFetchWithCircuitBreaker"
  | "fetchSteamCurrentPlayers" | "fetchSteamLatestUpdateSize" | "findSteamGame" | "fetchSteamPriceDetails"
  | "enrichDealData" | "fetchSteamReviewData" | "extractSteamOfferEndDate"
  | "fetchGameDlcs" | "fetchServerStatus" | "resolveYouTubeChannel" | "fetchYouTubeFeed" | "fetchYouTubeVideoMetadata"
  | "dealHash";

type CommandMongoDependencies = Pick<MongoContextExports, CommandMongoKey> & MongoContextExports["collections"];
type CommandSourceDependencies = Pick<SourceRegistryApi, CommandSourceKey>;
export type CommandPlatformDependencies = {
  checkChannelPermissions: typeof checkChannelPermissions;
  redis: RedisRuntime;
  redisCache: Pick<RedisCache, "getJson" | "setJson">;
  adminAlert: AdminAlerts["adminAlert"];
};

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

export function selectCommandMongoDependencies(source: MongoContextExports): CommandMongoDependencies {
  return {
    ...source.collections,
    logger: source.logger,
    env: source.env,
    DEFAULT_CURRENCY: source.DEFAULT_CURRENCY,
    SUPPORTED_CURRENCIES: source.SUPPORTED_CURRENCIES,
    getCurrencyConfig: source.getCurrencyConfig,
    formatPrice: source.formatPrice,
    getGuildSettings: source.getGuildSettings,
    guildLanguages: source.guildLanguages,
    getGuildCacheSize: source.getGuildCacheSize,
    withMongoRetry: source.withMongoRetry,
    saveFetchSnapshot: source.saveFetchSnapshot,
    loadFetchSnapshot: source.loadFetchSnapshot,
    loadDealsFetchSnapshots: source.loadDealsFetchSnapshots,
    loadSourceHealth: source.loadSourceHealth,
    loadSourceActivity: source.loadSourceActivity,
    getOutboxPaused: source.getOutboxPaused,
    getSystemTimes: source.getSystemTimes,
    saveSystemTime: source.saveSystemTime,
    decodeUpdateFetchSnapshot: source.decodeUpdateFetchSnapshot,
    decodePendingDiscountSnapshot: source.decodePendingDiscountSnapshot,
    runConcurrent: source.runConcurrent,
    runRaidIntervention: source.runRaidIntervention,
    captureRaidBaseline: source.captureRaidBaseline,
    captureWebhookBaseline: source.captureWebhookBaseline,
    transactionRunner: source.transactionRunner
  };
}

function selectCommandSourceDependencies(source: SourceRegistryApi): CommandSourceDependencies {
  return {
    MAX_DEALS: source.MAX_DEALS,
    FETCH_CONCURRENCY: source.FETCH_CONCURRENCY,
    truncate: source.truncate,
    safeCheerioLoad: source.safeCheerioLoad,
    httpReq: source.httpReq,
    fetchDeals: source.fetchDeals,
    fetchSteamAppPrices: source.fetchSteamAppPrices,
    getLatestForAllGames: source.getLatestForAllGames,
    executeFetchWithCircuitBreaker: source.executeFetchWithCircuitBreaker,
    fetchSteamCurrentPlayers: source.fetchSteamCurrentPlayers,
    fetchSteamLatestUpdateSize: source.fetchSteamLatestUpdateSize,
    findSteamGame: source.findSteamGame,
    fetchSteamPriceDetails: source.fetchSteamPriceDetails,
    enrichDealData: source.enrichDealData,
    fetchSteamReviewData: source.fetchSteamReviewData,
    extractSteamOfferEndDate: source.extractSteamOfferEndDate,
    fetchGameDlcs: source.fetchGameDlcs,
    fetchServerStatus: source.fetchServerStatus,
    resolveYouTubeChannel: source.resolveYouTubeChannel,
    fetchYouTubeFeed: source.fetchYouTubeFeed,
    fetchYouTubeVideoMetadata: source.fetchYouTubeVideoMetadata,
    dealHash: source.dealHash
  };
}

export function createCommandRuntimeDependencies(input: CommandRuntimeInput): CommandRuntimeDependencies {
  return {
    discord: createDiscordRuntimeBindings(),
    mongo: selectCommandMongoDependencies(input.mongo),
    sources: selectCommandSourceDependencies(input.sources),
    platform: {
      checkChannelPermissions,
      redis: input.redis,
      redisCache: input.redisCache,
      adminAlert: input.adminAlert
    }
  };
}
