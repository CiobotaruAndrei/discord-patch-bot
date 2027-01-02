"use strict";

import type { CommandReplies } from "../../command-presentation/presentationContracts.js";
import type { GuildSettingsReader } from "../../guild-config/guildSettingsTypes.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type { GuildWriteModel } from "../../guild-config/guildDocumentWrites.js";
import type {
  ChatInputInteraction,
  IntegerOption,
  InteractionGuildRef,
  InteractionUserRef,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { DiscordReplyPayload } from "../../../shared/discordReplyPayload.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { PlayerCountWatchCleanupModel, PlayerCountWatchModelLike } from "../../player-count/playerCountWatchRepository.js";
import type { DealInfo, FetchResult } from "../../../sources/sourceTypes.js";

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

export type SubscriptionInteractionDeps = CommandReplies<InteractionPayload> & GuildSettingsReader & {
  GuildModel: GuildWriteModel;
  PlayerCountWatchModel: PlayerCountWatchModelLike & PlayerCountWatchCleanupModel;
  logger: LoggerFunction;
  DEFAULT_CURRENCY: string;
  getLatestForAllGames: (games: readonly GameConfig[]) => Promise<FetchResult[]>;
  fetchDeals: (options: { currency: string }) => Promise<DealInfo[]>;
  dealHash: (deal: DealInfo) => string;
  seedSeenUpdates: (guildId: string, entries: Array<{ gameKey: string; updateId: string; publishedAt?: string | Date | null }>) => Promise<void>;
  seedSeenDiscounts: (guildId: string, hashes: string[]) => Promise<void>;
  seedBaselineDlc: (guildId: string, games: readonly GameConfig[]) => Promise<readonly string[]>;
  fetchSteamCurrentPlayers: (appId: string | number) => Promise<{ playerCount: number; success: boolean }>;
  DEALS_HISTORY_LIMIT: number;
  OP_UPDATE_OPTS: Record<string, unknown>;
  setDealsCache: (currency: string, deals: DealInfo[]) => void;
  canSendEmbeds: (channel: DiscordChannel | null | undefined, botId: string) => boolean;
  listMissingChannelPerms: (channel: DiscordChannel | null | undefined, botId: string) => string[] | null;
  missingChannelPermsMessage: (missing?: string[] | null) => string;
  makeActivationId: () => string;
  formatUserError: (err: unknown, fallback: string) => string;
};

export interface SubscriptionFamily {
  start: (interaction: SubscriptionInteraction, guildId: string, channel: DiscordChannel, games: readonly GameConfig[]) => Promise<unknown>;
  stop: (interaction: SubscriptionInteraction, guildId: string, games: readonly GameConfig[]) => Promise<unknown>;
}

export type SubscriptionContext = SubscriptionInteractionDeps & {
};
