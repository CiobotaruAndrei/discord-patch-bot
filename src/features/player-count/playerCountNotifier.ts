"use strict";

import type { GameConfig } from "../../config/configTypes.js";
import type { NotificationDiscordClient } from "../notifications/outboundChannel.js";
import { errorMessage } from "../../shared/errors.js";
import ________shared_utilities from "../../shared/utilities.js";
import { watchlistGameFilter } from "./playerCountWatchlist.js";
import type { PlayerCountChange } from "./playerCountChangeSignal.js";
import type { MilestoneGuildDoc, GuildModelLike, PlayerCountLogger } from "./playerCountTypes.js";
import { isPermanentDiscordError, sendTargetOf } from "../notifications/outboundChannel.js";
import type { PlayerCountWatchRecord } from "./playerCountWatchRepository.js";
const { mapWithConcurrency } = ________shared_utilities;

export interface PlayerCountNotifierDeps {
  GuildModel: GuildModelLike;
  logger: PlayerCountLogger;
  concurrency: number;
  listWatched(guildIds: readonly string[], gameKey: string): Promise<Map<string, PlayerCountWatchRecord>>;
  claimChange(
    guild: MilestoneGuildDoc,
    game: GameConfig,
    playerCount: number,
    fetchedAt: Date,
    watched: PlayerCountWatchRecord | undefined
  ): Promise<PlayerCountChange | null>;
  releaseChange(previous: PlayerCountWatchRecord, claimed: { playerCount: number; fetchedAt: Date }): Promise<boolean>;
}

export function createPlayerCountNotifier(deps: PlayerCountNotifierDeps) {
  const { GuildModel, logger, concurrency: REFRESH_CONCURRENCY, listWatched, claimChange, releaseChange } = deps;

  async function disableOnPermanentError(guildId: string, channelId: string, err: unknown, context: string): Promise<void> {
    if (!isPermanentDiscordError(err) || !GuildModel.updateOne || !channelId) return;
    logger("WARN", context, `Dezactivez player-count pentru guild ${guildId} (eroare Discord permanenta)`, errorMessage(err));
    await GuildModel.updateOne(
      { _id: guildId, playerCountChannelId: channelId },
      { $set: { playerCountSubscribed: false, playerCountChannelId: null, playerCountInitializing: false, playerCountActivationId: null } }
    ).catch(() => undefined);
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
    await mapWithConcurrency(guilds, REFRESH_CONCURRENCY, async guild => {
      const channelId = String(guild.playerCountChannelId || "");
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
      const change = await claimChange(guild, game, playerCount, fetchedAt, previous);
      if (!change) return null;
      const sign = change.absoluteChange > 0 ? "+" : "";
      try {
        await target.send({
          embeds: [{
            title: `Schimbare mare de player-count: ${game.name}`,
            color: change.direction === "up" ? 0x2ecc71 : 0xe74c3c,
            description: `Anterior: **${(playerCount - change.absoluteChange).toLocaleString("en-US")}**\nAcum: **${playerCount.toLocaleString("en-US")}**\nSchimbare: **${sign}${change.absoluteChange.toLocaleString("en-US")} (${sign}${change.percentChange.toFixed(1)}%)**`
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
    });
  }

  async function notifyMilestone(client: NotificationDiscordClient | null | undefined, game: GameConfig, previous: number, current: number, reachedAt: Date): Promise<void> {
    if (!client) return;
    const guilds = await GuildModel.find({
      playerCountSubscribed: true,
      playerCountChannelId: { $ne: null },
      ...watchlistGameFilter(game.key)
    }).lean();
    await mapWithConcurrency(guilds, REFRESH_CONCURRENCY, async guild => {
      const channelId = String(guild.playerCountChannelId || "");
      if (!channelId) return null;
      try {
        const target = sendTargetOf(await client.channels.fetch(channelId));
        if (!target) return null;
        await target.send({
          embeds: [{
            title: `Record nou de jucatori: ${game.name}`,
            color: 0x2ecc71,
            description: `Record vechi: **${previous.toLocaleString("en-US")}**\nRecord nou: **${current.toLocaleString("en-US")}**\nDiferenta: **+${(current - previous).toLocaleString("en-US")}**\nData: <t:${Math.floor(reachedAt.getTime() / 1000)}:F>`
          }]
        });
      } catch (err: unknown) {
        await disableOnPermanentError(guild._id, channelId, err, "PLAYER_COUNT_MILESTONE");
        logger("WARN", "PLAYER_COUNT_MILESTONE", `Notificarea milestone a esuat pentru guild ${guild._id}`, errorMessage(err));
      }
      return null;
    });
  }

  return { notifyPlayerCountChanges, notifyMilestone };
}
