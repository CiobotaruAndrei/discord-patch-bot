"use strict";

import type {
  ChatInputInteraction,
  IntegerOption,
  InteractionGuildRef,
  InteractionUserRef,
  StringOption,
  SubcommandOption
} from "./discordInteractionPorts.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { PlayerCountWatchCleanupModel, PlayerCountWatchModelLike } from "../player-count/playerCountWatchRepository.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { DealInfo, FetchResult } from "../../sources/sourceTypes.js";

type SubscriptionLogger = (level: string, context: string, message: string, meta?: unknown) => void;
export type MongoWriteResult = WriteCounts;
export type InteractionPayload = DiscordReplyPayload;

export interface DiscordChannel {
  id: string;
}

export type SubscriptionInteraction = ChatInputInteraction<
  SubcommandOption & Partial<StringOption> & Partial<IntegerOption>,
  InteractionGuildRef,
  InteractionPayload
> & {
  channel?: DiscordChannel | null;
  client?: { user?: InteractionUserRef | null } | null;
};

type GuildModelLike = {
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<MongoWriteResult>;
};

export type SubscriptionInteractionDeps = {
  GuildModel: GuildModelLike;
  PlayerCountWatchModel: PlayerCountWatchModelLike & PlayerCountWatchCleanupModel;
  logger: SubscriptionLogger;
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  DEFAULT_CURRENCY: string;
  getLatestForAllGames: (games: readonly GameConfig[]) => Promise<FetchResult[]>;
  fetchDeals: (options: { currency: string }) => Promise<DealInfo[]>;
  dealHash: (deal: DealInfo) => string;
  seedSeenUpdates: (guildId: string, entries: Array<{ gameKey: string; updateId: string; publishedAt?: string | Date | null }>) => Promise<void>;
  seedSeenDiscounts: (guildId: string, hashes: string[]) => Promise<void>;
  seedBaselineDlc?: (guildId: string, games: readonly GameConfig[]) => Promise<readonly string[]>;
  fetchSteamCurrentPlayers(appId: string | number): Promise<{ playerCount: number; success: boolean }>;
  DEALS_HISTORY_LIMIT: number;
  OP_UPDATE_OPTS: Record<string, unknown>;
  setDealsCache: (currency: string, deals: DealInfo[]) => void;
  safeDefer: (interaction: SubscriptionInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: SubscriptionInteraction, payload: InteractionPayload) => Promise<unknown>;
  canSendEmbeds: (channel: DiscordChannel | null | undefined, botId: string) => boolean;
  listMissingChannelPerms: (channel: DiscordChannel | null | undefined, botId: string) => string[] | null;
  missingChannelPermsMessage: (missing?: string[] | null) => string;
  makeActivationId: () => string;
  formatUserError: (err: unknown, fallback: string) => string;
};

export interface SubscriptionFamily {
  start(interaction: SubscriptionInteraction, guildId: string, channel: DiscordChannel, games: readonly GameConfig[]): Promise<unknown>;
  stop(interaction: SubscriptionInteraction, guildId: string, games: readonly GameConfig[]): Promise<unknown>;
}

export type SubscriptionContext = SubscriptionInteractionDeps & {
  MessageFlags: { Ephemeral: number };
};
