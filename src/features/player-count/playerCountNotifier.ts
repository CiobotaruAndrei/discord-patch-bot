"use strict";

import { idIfKnown } from "../../shared/knownIds.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { NotificationDiscordClient } from "../notification-delivery/outboundChannel.js";
import { errorMessage } from "../../shared/errors.js";
import { mapWithConcurrency } from "../../shared/concurrentWork.js";
import { watchlistGameFilter } from "./playerCountWatchlist.js";
import type { PlayerCountChange } from "./playerCountChangeSignal.js";
import type { MilestoneGuildDoc, GuildModelLike } from "./playerCountTypes.js";
import { PLAYER_COUNT_CHANNEL_LOSS } from "./playerCountRecoverySpecs.js";
import { stopModuleAfterChannelLoss, type ChannelLossAlert } from "../notification-delivery/channelLoss.js";
import { isPermanentDiscordError, sendTargetOf } from "../notification-delivery/outboundChannel.js";
import type { PlayerCountWatchRecord } from "./playerCountWatchRepository.js";
import { inLanguage, tr } from "../../shared/language/botLanguage.js";
import { discordTime } from "../../shared/discordMoment.js";
interface PlayerCountNotifierDeps {
  GuildModel: GuildModelLike;
  logger: LoggerFunction;
  concurrency: number;
  adminAlert: ChannelLossAlert;
  listWatched: (guildIds: readonly string[], gameKey: string) => Promise<Map<string, PlayerCountWatchRecord>>;
  claimChange: (
    guild: MilestoneGuildDoc,
    game: GameConfig,
    playerCount: number,
    fetchedAt: Date,
    watched: PlayerCountWatchRecord | undefined
  ) => Promise<PlayerCountChange | null>;
  releaseChange: (previous: PlayerCountWatchRecord, claimed: { playerCount: number; fetchedAt: Date }) => Promise<boolean>;
}

export function createPlayerCountNotifier(deps: PlayerCountNotifierDeps) {
  const { GuildModel, logger, concurrency: REFRESH_CONCURRENCY, listWatched, claimChange, releaseChange } = deps;

  async function disableOnPermanentError(guildId: string, channelId: string, err: unknown, context: string): Promise<boolean> {
    if (!isPermanentDiscordError(err)) return false;
    const updateOne = GuildModel.updateOne?.bind(GuildModel);
    if (!updateOne || !channelId) return true;
    logger("WARN", context, `Dezactivez player-count pentru guild ${guildId} (eroare Discord permanenta)`, errorMessage(err));
    await stopModuleAfterChannelLoss({ GuildModel: { updateOne }, adminAlert: deps.adminAlert }, PLAYER_COUNT_CHANNEL_LOSS, guildId, channelId, errorMessage(err))
      .catch((error: unknown) => {
        logger("WARN", context, `Dezactivarea player-count nu a fost confirmata pentru guild ${guildId}`, errorMessage(error));
      });
    return true;
  }

  async function notifyPlayerCountChanges(
    client: NotificationDiscordClient | null | undefined,
    game: GameConfig,
    playerCount: number,
    fetchedAt: Date
  ): Promise<void> {
    if (!client) return;
    const guilds = await GuildModel.find({
      playerCountSubscribed: true,
      playerCountChannelId: { $ne: null },
      ...watchlistGameFilter(game.key)
    }).lean();
    const watched = await listWatched(guilds.map(guild => guild._id), game.key);
    await mapWithConcurrency(guilds, REFRESH_CONCURRENCY, guild => inLanguage(guild.language, async () => {
      const channelId = idIfKnown(guild.playerCountChannelId);
      if (!channelId) return null;
      let channel = null;
      try {
        channel = await client.channels.fetch(channelId);
      } catch (err) {
        await disableOnPermanentError(guild._id, channelId, err, "PLAYER_COUNT");
        return null;
      }
      const target = sendTargetOf(channel);
      if (!target) return null;
      const previous = watched.get(guild._id);
      const change = await claimChange(guild, game, playerCount, fetchedAt, previous).catch((error: unknown) => {
        logger("WARN", "PLAYER_COUNT", `Schimbarea ${game.key} nu a putut fi verificata pentru guild ${guild._id}; celelalte servere continua`, errorMessage(error));
        return null;
      });
      if (!change) return null;
      const sign = change.absoluteChange > 0 ? "+" : "";
      try {
        await target.send({
          embeds: [{
            title: tr`Schimbare mare de player-count: ${game.name}`,
            color: change.direction === "up" ? 0x2ecc71 : 0xe74c3c,
            description: tr`Anterior: **${(playerCount - change.absoluteChange).toLocaleString("en-US")}**\nAcum: **${playerCount.toLocaleString("en-US")}**\nSchimbare: **${sign}${change.absoluteChange.toLocaleString("en-US")} (${sign}${change.percentChange.toFixed(1)}%)**`
          }]
        });
      } catch (err) {
        await disableOnPermanentError(guild._id, channelId, err, "PLAYER_COUNT");
        if (previous) {
          await releaseChange(previous, { playerCount, fetchedAt }).catch((releaseError: unknown) => {
            logger("WARN", "PLAYER_COUNT", `Schimbarea ${game.key} nu a putut fi eliberata pentru guild ${guild._id}`, errorMessage(releaseError));
          });
        }
        logger("WARN", "PLAYER_COUNT", `Nu am putut trimite alerta player-count in guild ${guild._id} (${game.key})`, errorMessage(err));
      }
      return null;
    }));
  }

  async function notifyMilestone(client: NotificationDiscordClient | null | undefined, game: GameConfig, previous: number, current: number, reachedAt: Date, onlyGuildIds: readonly string[] | null = null): Promise<string[]> {
    if (!client) return [];
    const missedGuildIds: string[] = [];
    const guilds = await GuildModel.find({
      ...(onlyGuildIds ? { _id: { $in: [...onlyGuildIds] } } : {}),
      playerCountSubscribed: true,
      playerCountChannelId: { $ne: null },
      ...watchlistGameFilter(game.key)
    }).lean();
    await mapWithConcurrency(guilds, REFRESH_CONCURRENCY, guild => inLanguage(guild.language, async () => {
      const channelId = idIfKnown(guild.playerCountChannelId);
      if (!channelId) return null;
      try {
        const target = sendTargetOf(await client.channels.fetch(channelId));
        if (!target) return null;
        await target.send({
          embeds: [{
            title: tr`Record nou de jucatori: ${game.name}`,
            color: 0x2ecc71,
            description: tr`Record vechi: **${previous.toLocaleString("en-US")}**\nRecord nou: **${current.toLocaleString("en-US")}**\nDiferenta: **+${(current - previous).toLocaleString("en-US")}**\nData: ${discordTime(reachedAt, "F")}`
          }]
        });
      } catch (err: unknown) {
        if (!await disableOnPermanentError(guild._id, channelId, err, "PLAYER_COUNT_MILESTONE")) missedGuildIds.push(guild._id);
        logger("WARN", "PLAYER_COUNT_MILESTONE", `Notificarea milestone a esuat pentru guild ${guild._id}`, errorMessage(err));
      }
      return null;
    }));
    return missedGuildIds;
  }

  return { notifyPlayerCountChanges, notifyMilestone };
}
