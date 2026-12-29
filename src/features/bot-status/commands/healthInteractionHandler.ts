"use strict";
import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { matchesCommandAnywhere } from "../../command-routing/commandMatch.js";
import { createInteractionErrorPayload } from "../../command-routing/interactionErrorPayload.js";

import type {
  AlwaysReplies,
  ChatInputInteraction,
  PartialInteractionGuildRef,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { RedisStatus } from "../../../infra/redis/redisClient.js";

import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { errorDetail } from "../../../shared/errors.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { type DeferredText, msg, tr } from "../../../shared/language/botLanguage.js";

type DiscordInteraction = ChatInputInteraction<StringOption, PartialInteractionGuildRef> & AlwaysReplies & {
  client?: { isReady?: () => boolean; ws?: { ping?: number } } | null;
};

interface CacheSizesLike { single: number; dlc: number }

interface HealthSnapshot {
  discordReady: boolean;
  discordPing: number;
  mongoReadyState: number;
  redisStatus: RedisStatus;
  cacheSizes: CacheSizesLike;
  uptimeSeconds: number;
}

interface HealthDeclaredKeysDeps {
  logger: LoggerFunction;
  enforceCooldown: (interaction: DiscordInteraction, command: string) => Promise<boolean>;
  startCommandLog: (interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>) => CommandLogEnd;
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, payload: unknown) => Promise<unknown>;
  getCacheSizes: () => CacheSizesLike;
  getMongoReadyState: () => number;
  getRedisStatus: () => RedisStatus;
  MessageFlags: { Ephemeral: number };
}

type HealthContext = Omit<HealthDeclaredKeysDeps, "getMongoReadyState" | "getRedisStatus">;

const MONGO_STATE_LABELS: Record<number, DeferredText> = {
  0: msg("deconectat"),
  1: msg("conectat"),
  2: msg("se conecteaza"),
  3: msg("se deconecteaza")
};

const REDIS_STATUS_LABELS: Record<RedisStatus, DeferredText> = {
  disabled: msg("⚪ dezactivat"),
  connected: msg("🟢 conectat"),
  disconnected: msg("🔴 deconectat")
};

function formatUptime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const parts: string[] = [];
  if (days) parts.push(`${days}z`);
  if (hours) parts.push(`${hours}h`);
  parts.push(`${minutes}m`);
  return parts.join(" ");
}

function buildHealthEmbed(snapshot: HealthSnapshot): { title: string; description: string; color: number; fields: Array<{ name: string; value: string; inline: boolean }>; footer: { text: string } } {
  const mongoOk = snapshot.mongoReadyState === 1;
  const ok = snapshot.discordReady && mongoOk;
  const discordLine = `Discord: ${snapshot.discordReady ? tr`🟢 conectat` : tr`🔴 neconectat`}${snapshot.discordPing >= 0 ? ` (ping ${snapshot.discordPing}ms)` : ""}`;
  const mongoLine = `MongoDB: ${mongoOk ? "🟢" : "🔴"} ${MONGO_STATE_LABELS[snapshot.mongoReadyState] || tr`necunoscut`}`;
  const redisLine = `Redis: ${REDIS_STATUS_LABELS[snapshot.redisStatus]}`;
  return {
    title: ok ? tr`Stare bot: OK 🟢` : tr`Stare bot: degradat 🟠`,
    description: `${discordLine}\n${mongoLine}\n${redisLine}`,
    color: ok ? 0x2ecc71 : 0xe67e22,
    fields: [
      { name: "Uptime", value: formatUptime(snapshot.uptimeSeconds), inline: true },
      { name: "Cache", value: `single ${snapshot.cacheSizes.single} · dlc ${snapshot.cacheSizes.dlc}`, inline: true }
    ],
    footer: { text: tr`Metrici detaliate (surse, coada outbox, cron) la /metrics` }
  };
}

function createHealthInteractionHandler(deps: HealthDeclaredKeysDeps) {
  const { enforceCooldown, startCommandLog, safeDefer, safeEdit, getCacheSizes, getMongoReadyState, getRedisStatus } = deps;

  async function handleHealthInteraction(interaction: DiscordInteraction): Promise<unknown> {
    if (!(await enforceCooldown(interaction, "health"))) return undefined;
    const endLog = startCommandLog(interaction, "health");
    await safeDefer(interaction, true);
    const snapshot: HealthSnapshot = {
      discordReady: interaction.client?.isReady?.() === true,
      discordPing: Number(interaction.client?.ws?.ping ?? -1),
      mongoReadyState: getMongoReadyState(),
      redisStatus: getRedisStatus(),
      cacheSizes: getCacheSizes(),
      uptimeSeconds: Math.floor(process.uptime())
    };
    endLog("ok");
    return safeEdit(interaction, { embeds: [buildHealthEmbed(snapshot)] });
  }

  return { handleHealthInteraction };
}

function isHealthCommand(interaction: unknown): boolean {
  return matchesCommandAnywhere(interaction, "health");
}

type HealthContextWithDb = HealthContext & {
  GuildModel?: { db?: { readyState?: number } };
  redis?: { status(): RedisStatus };
};

function buildHealthCommandHandler(target: HealthContextWithDb) {
  const getMongoReadyState = () => {
    try {
      return Number(target.GuildModel?.db?.readyState ?? 0);
    } catch {
      return 0;
    }
  };
  const getRedisStatus = (): RedisStatus => {
    try {
      return target.redis?.status() ?? "disabled";
    } catch {
      return "disabled";
    }
  };
  const handlers = createHealthInteractionHandler({
    logger: target.logger,
    enforceCooldown: target.enforceCooldown,
    startCommandLog: target.startCommandLog,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    getCacheSizes: target.getCacheSizes,
    getMongoReadyState,
    getRedisStatus,
    MessageFlags: target.MessageFlags
  });
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isHealthCommand(interaction),
    handle: async (interaction) => {
      const di = interaction;
      try {
        return await handlers.handleHealthInteraction(di);
      } catch (err: unknown) {
        target.logger?.("ERROR", "HEALTH_INTERACTION", "Eroare in handler-ul /health", errorDetail(err));
        const payload = createInteractionErrorPayload(target.MessageFlags);
        try {
          if ((di.deferred || di.replied) && typeof di.followUp === "function") {
            await di.followUp(payload);
          } else {
            await di.reply(payload);
          }
        } catch {  }
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default {
  buildCommandHandler: buildHealthCommandHandler,
  buildHealthEmbed,
  formatUptime
};

export const HEALTH_HANDLER_KEYS = [
  "GuildModel",
  "MessageFlags",
  "enforceCooldown",
  "getCacheSizes",
  "logger",
  "redis",
  "safeDefer",
  "safeEdit",
  "startCommandLog"
] as const;

export type HealthKeysProof = Proven<ExactKeys<Parameters<typeof buildHealthCommandHandler>[0], typeof HEALTH_HANDLER_KEYS>>;
