"use strict";

import type { PeriodicCheck } from "../notification-delivery/periodicCheck.js";
import type { LoggerFunction } from "../../shared/logging.js";
export type { PlayerCountSnapshot, PlayerCountHistoryPoint, PlayerCountRecord, PlayerCountEndpoints } from "./playerCountTypes.js";

import type { GameConfig } from "../../config/configTypes.js";
import type { NotificationDiscordClient } from "../notification-delivery/outboundChannel.js";
import type { ChannelLossAlert } from "../notification-delivery/channelLoss.js";
import { errorMessage } from "../../shared/errors.js";
import ________shared_utilities from "../../shared/utilities.js";
import { evaluatePlayerCountChange, type PlayerCountChange } from "./playerCountChangeSignal.js";
import { resumeInterruptedActivations } from "../notification-delivery/interruptedActivations.js";
import { PLAYER_COUNT_ACTIVATION } from "./playerCountRecoverySpecs.js";
import { createPlayerCountNotifier } from "./playerCountNotifier.js";
import { createPlayerCountQueryService } from "./playerCountQueryService.js";
import { validCount, validDate } from "./playerCountTypes.js";
import type {
  GuildModelLike,
  MilestoneGuildDoc,
  PlayerCountHistoryModelLike,
  PlayerCountRecordLeanDoc,
  PlayerCountRecordModelLike,
  PlayerCountSnapshotModelLike,
  SteamCurrentPlayersLike
} from "./playerCountTypes.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { createPlayerCountWatchRepository, forgetGuildPlayerCounts } from "./playerCountWatchRepository.js";
import type { PlayerCountWatchCleanupModel, PlayerCountWatchModelLike, PlayerCountWatchRecord } from "./playerCountWatchRepository.js";
const { mapWithConcurrency } = ________shared_utilities;

interface PlayerCountSnapshotDeps {
  PlayerCountSnapshotModel: PlayerCountSnapshotModelLike;
  PlayerCountWatchModel: PlayerCountWatchModelLike & PlayerCountWatchCleanupModel;
  PlayerCountHistoryModel?: PlayerCountHistoryModelLike;
  PlayerCountRecordModel?: PlayerCountRecordModelLike;
  GuildModel?: GuildModelLike;
  fetchSteamCurrentPlayers(appId: string | number): Promise<SteamCurrentPlayersLike>;
  logger: LoggerFunction;
  adminAlert?: ChannelLossAlert;
}

interface PlayerCountRefreshResult {
  refreshed: number;
  failed: number;
  milestones: number;
}

const REFRESH_CONCURRENCY = 5;
const CHANGE_COOLDOWN_MS = 6 * 60 * 60_000;
const COMPARABLE_MEASUREMENT_MS = 6 * 60 * 60_000;
const RECORD_ANNOUNCEMENT_COOLDOWN_MS = 24 * 60 * 60_000;

function createPlayerCountSnapshotService(deps: PlayerCountSnapshotDeps) {
  const {
    PlayerCountSnapshotModel,
    fetchSteamCurrentPlayers,
    logger
  } = deps;
  const watchRepository = createPlayerCountWatchRepository(deps.PlayerCountWatchModel);
  const PlayerCountHistoryModel: PlayerCountHistoryModelLike = deps.PlayerCountHistoryModel || {
    create: async () => undefined,
    find: () => ({ sort: () => ({ lean: async () => [], limit: () => ({ lean: async () => [] }) }) })
  };
  const PlayerCountRecordModel: PlayerCountRecordModelLike = deps.PlayerCountRecordModel || {
    findById: () => ({ lean: async () => null }),
    find: () => ({ lean: async () => [] }),
    updateOne: async () => undefined
  };
  const GuildModel: GuildModelLike = deps.GuildModel || {
    find: () => ({ lean: async () => [] })
  };

  async function claimPlayerCountChange(
    guild: MilestoneGuildDoc,
    game: GameConfig,
    playerCount: number,
    fetchedAt: Date,
    watched: PlayerCountWatchRecord | undefined
  ): Promise<PlayerCountChange | null> {
    const appId = String(game.appId);
    if (!watched) {
      await watchRepository.startWatching({ guildId: guild._id, gameKey: game.key, appId, playerCount, fetchedAt });
      return null;
    }
    const previousAt = validDate(watched.fetchedAt);
    const outdated = previousAt !== null && fetchedAt.getTime() - previousAt.getTime() > COMPARABLE_MEASUREMENT_MS;
    if (watched.appId !== appId || outdated) {
      await watchRepository.seedMeasurement({ guildId: guild._id, gameKey: game.key, appId, playerCount, fetchedAt });
      return null;
    }
    const previousCount = validCount(watched.playerCount);
    if (!previousAt || previousCount === null) return null;
    const change = evaluatePlayerCountChange(previousCount, playerCount);
    const lastNotifiedAt = validDate(watched.lastNotifiedAt ?? undefined);
    const cooldownActive = change.direction === watched.lastDirection
      && Boolean(lastNotifiedAt && fetchedAt.getTime() - lastNotifiedAt.getTime() < CHANGE_COOLDOWN_MS);
    const notify = change.significant && change.direction !== "flat" && !cooldownActive;
    const claimed = await watchRepository.claimObservation(
      guild._id,
      game.key,
      { playerCount: previousCount, fetchedAt: previousAt },
      { playerCount, fetchedAt, appId, notifiedDirection: notify && change.direction !== "flat" ? change.direction : null }
    );
    return notify && claimed ? change : null;
  }

  const notifier = createPlayerCountNotifier({
    GuildModel,
    logger,
    concurrency: REFRESH_CONCURRENCY,
    adminAlert: deps.adminAlert,
    listWatched: (guildIds, gameKey) => watchRepository.listForGuilds(guildIds, gameKey),
    claimChange: claimPlayerCountChange,
    releaseChange: watchRepository.releaseObservation
  });
  const { notifyPlayerCountChanges, notifyMilestone } = notifier;

  async function announceRecord(
    client: NotificationDiscordClient | null | undefined,
    game: GameConfig,
    record: { previousCount: number; playerCount: number; reachedAt: Date },
    onlyGuildIds: readonly string[] | null
  ): Promise<void> {
    const missedGuildIds = await notifyMilestone(client, game, record.previousCount, record.playerCount, record.reachedAt, onlyGuildIds).catch((error: unknown) => {
      logger("WARN", "PLAYER_COUNT_MILESTONE", `Serverele abonate la ${game.key} nu au putut fi citite; recordul se anunta la verificarea urmatoare`, errorMessage(error));
      return onlyGuildIds;
    });
    if (missedGuildIds?.length === 0) return;
    await PlayerCountRecordModel.updateOne(
      { _id: String(game.appId) },
      { $set: { missedAnnouncement: { previousCount: record.previousCount, guildIds: missedGuildIds } } }
    );
  }

  async function retryMissedAnnouncement(
    client: NotificationDiscordClient | null | undefined,
    game: GameConfig,
    stored: PlayerCountRecordLeanDoc | null,
    record: { playerCount: number; reachedAt: Date },
    announcementExpired: boolean
  ): Promise<void> {
    const missed = stored?.missedAnnouncement;
    if (!missed || !client) return;
    await PlayerCountRecordModel.updateOne({ _id: String(game.appId) }, { $unset: { missedAnnouncement: "" } });
    if (!announcementExpired) await announceRecord(client, game, { ...record, previousCount: missed.previousCount }, missed.guildIds);
  }

  async function persistPoint(game: GameConfig, players: SteamCurrentPlayersLike, client?: NotificationDiscordClient | null): Promise<boolean> {
    const appId = String(game.appId);
    const fetchedAt = new Date();
    await Promise.all([
      PlayerCountSnapshotModel.updateOne(
        { _id: appId },
        { $set: { gameKey: game.key, playerCount: players.playerCount, fetchedAt } },
        { upsert: true }
      ),
      PlayerCountHistoryModel.create({ appId, gameKey: game.key, playerCount: players.playerCount, fetchedAt })
    ]);
    await notifyPlayerCountChanges(client, game, players.playerCount, fetchedAt);
    const previous = await PlayerCountRecordModel.findById(appId).lean();
    const previousCount = validCount(previous?.playerCount);
    const announcedAt = validDate(previous?.announcedAt);
    const announcementDue = !announcedAt || fetchedAt.getTime() - announcedAt.getTime() >= RECORD_ANNOUNCEMENT_COOLDOWN_MS;
    if (previousCount !== null && players.playerCount <= previousCount) {
      await retryMissedAnnouncement(client, game, previous, { playerCount: previousCount, reachedAt: validDate(previous?.reachedAt) ?? fetchedAt }, announcementDue);
      return false;
    }
    await PlayerCountRecordModel.updateOne(
      { _id: appId },
      { $set: { gameKey: game.key, playerCount: players.playerCount, reachedAt: fetchedAt, ...(announcementDue ? { announcedAt: fetchedAt } : {}) }, ...(announcementDue ? { $unset: { missedAnnouncement: "" } } : {}) },
      { upsert: true }
    );
    if (previousCount === null) return false;
    const record = { playerCount: players.playerCount, reachedAt: fetchedAt };
    if (announcementDue) await announceRecord(client, game, { ...record, previousCount }, null);
    else await retryMissedAnnouncement(client, game, previous, record, false);
    return true;
  }

  async function refreshPlayerCountSnapshots(
    games: readonly GameConfig[],
    shouldAbort: (() => boolean) | null = null,
    client?: NotificationDiscordClient | null
  ): Promise<PlayerCountRefreshResult> {
    const candidates = (Array.isArray(games) ? games : []).filter(game => Boolean(game.appId));
    let refreshed = 0;
    let failed = 0;
    let milestones = 0;
    if (!candidates.length) return { refreshed, failed, milestones };
    await resumeInterruptedActivations({
      GuildModel,
      logger,
      forgetMeasurements: guildId => forgetGuildPlayerCounts(deps.PlayerCountWatchModel, guildId)
    }, PLAYER_COUNT_ACTIVATION);
    await mapWithConcurrency(candidates, REFRESH_CONCURRENCY, async game => {
      if (shouldAbort?.()) return null;
      const appId = String(game.appId);
      try {
        const players = await fetchSteamCurrentPlayers(appId);
        if (!players.success) {
          failed += 1;
          return null;
        }
        if (await persistPoint(game, players, client)) milestones += 1;
        refreshed += 1;
      } catch (err: unknown) {
        failed += 1;
        logger("WARN", "PLAYER_COUNT_SNAPSHOT", `Snapshot player-count esuat pentru appId ${appId}`, errorMessage(err));
      }
      return null;
    });
    return { refreshed, failed, milestones };
  }

  const queries = createPlayerCountQueryService({
    PlayerCountSnapshotModel,
    PlayerCountHistoryModel,
    PlayerCountRecordModel
  });
  const { readPlayerCountSnapshots, readPlayerCountHistory, readPlayerCountEndpoints, readPlayerCountRecords } = queries;

  return { refreshPlayerCountSnapshots, readPlayerCountSnapshots, readPlayerCountHistory, readPlayerCountEndpoints, readPlayerCountRecords };
}

const playerCountSnapshotModule = { createPlayerCountSnapshotService };

export default playerCountSnapshotModule;

export const PLAYER_COUNT_SNAPSHOT_KEYS = [
  "PlayerCountSnapshotModel",
  "PlayerCountWatchModel",
  "PlayerCountHistoryModel",
  "PlayerCountRecordModel",
  "GuildModel",
  "fetchSteamCurrentPlayers",
  "logger",
  "adminAlert"
] as const;

export type PlayerCountSnapshotKeysProof = Proven<ExactKeys<Parameters<typeof createPlayerCountSnapshotService>[0], typeof PLAYER_COUNT_SNAPSHOT_KEYS>>;

export function playerCountPeriodicCheck({ refreshPlayerCountSnapshots }: Pick<ReturnType<typeof createPlayerCountSnapshotService>, "refreshPlayerCountSnapshots">): PeriodicCheck {
  return { label: "refreshPlayerCountSnapshots", run: ({ client, games, shouldAbort }) => refreshPlayerCountSnapshots(games, shouldAbort, client) };
}
