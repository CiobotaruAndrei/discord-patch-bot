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

const COMMAND_MONGO_SERVICES = [
  "logger", "env", "DEFAULT_CURRENCY", "SUPPORTED_CURRENCIES", "getCurrencyConfig", "formatPrice",
  "getGuildSettings", "guildLanguages", "getGuildCacheSize", "withMongoRetry",
  "saveFetchSnapshot", "loadFetchSnapshot", "loadDealsFetchSnapshots", "loadSourceHealth", "loadSourceActivity",
  "getOutboxPaused", "getSystemTimes", "saveSystemTime",
  "decodeUpdateFetchSnapshot", "decodePendingDiscountSnapshot",
  "runRaidIntervention", "captureRaidBaseline", "captureWebhookBaseline",
  "transactionRunner", "runConcurrent"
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

type CommandMongoDependencies = Pick<MongoContextExports, typeof COMMAND_MONGO_SERVICES[number]> & MongoContextExports["collections"];
type CommandSourceDependencies = Pick<SourceRegistryApi, typeof COMMAND_SOURCE_SERVICES[number]>;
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
  return { ...source.collections, ...pickDeclaredKeys(source, COMMAND_MONGO_SERVICES) };
}

export function createCommandRuntimeDependencies(input: CommandRuntimeInput): CommandRuntimeDependencies {
  return {
    discord: createDiscordRuntimeBindings(),
    mongo: selectCommandMongoDependencies(input.mongo),
    sources: pickDeclaredKeys(input.sources, COMMAND_SOURCE_SERVICES),
    platform: {
      checkChannelPermissions,
      redis: input.redis,
      redisCache: input.redisCache,
      adminAlert: input.adminAlert
    }
  };
}
