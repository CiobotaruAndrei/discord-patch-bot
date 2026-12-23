"use strict";

import type { MongoWriteOutcome } from "../../types.js";
import type { RunConcurrent } from "../../shared/concurrencyPort.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { NotificationDiscordClient, ResolveOutboundChannelResult } from "./outboundChannel.js";
import type { GameDlc, DlcSourceDeps, FetchGameDlcsOutcome } from "../command-handlers/dlcSourceService.js";
import { currencyToSteamCountry } from "../command-handlers/dlcSourceService.js";
import { planDlcCandidates, buildDlcEmbed, collectBaselineDlcEntries, type DlcCandidate } from "./dlcNotificationPlanner.js";
import { planActiveGameBaseline } from "./activeGameBaseline.js";
import type { SeenDlcEntry } from "./seenDlcKeys.js";
import type { ReportRollbackFailure } from "./rollbackReporter.js";
import { runGuildNotificationCycle, type NotificationCycleEnvironment } from "./notificationCycle.js";
import { cronContextFor, type NotificationKind } from "../../shared/notificationKinds.js";
import { resolveWatchedGames } from "../player-count/playerCountWatchlist.js";

const NOTIFICATION_KIND: NotificationKind = "dlc";
const CRON_CONTEXT = cronContextFor(NOTIFICATION_KIND);
const DISCORD_EMBEDS_PER_MESSAGE = 10;
const CANDIDATE_SAFETY_LIMIT = 1000;

type Logger = (level: string, context: string, msg: string, meta?: unknown) => void;
type MongoWriteResult = MongoWriteOutcome;

interface DlcGuildDoc {
  _id: string | number;
  dlcChannelId?: string | null;
  dlcBaselineSeeded?: boolean;
  dlcBaselinedGames?: readonly string[];
  enabledGames?: readonly string[] | null;
}

interface GuildModelLike {
  find(filter: Record<string, unknown>): { lean(): Promise<DlcGuildDoc[]> };
  updateOne?(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

type ResolveOutboundChannel = (opts: {
  client: NotificationDiscordClient;
  guild: DlcGuildDoc;
  channelId: string | null | undefined;
  context: string;
  disableFn: (guildId: string, channelId: string, message: string) => Promise<MongoWriteResult>;
}) => Promise<ResolveOutboundChannelResult>;

export interface DlcNotificationServiceDeps {
  GuildModel: GuildModelLike;
  logger: Logger;
  runConcurrent: RunConcurrent;
  resolveOutboundChannel: ResolveOutboundChannel;
  claimSeenDlc: (guildId: string, channelId: string, gameKey: string, dlcKey: string) => Promise<MongoWriteResult>;
  rollbackSeenDlc: (guildId: string, gameKey: string, dlcKey: string) => Promise<MongoWriteResult>;
  loadSeenDlcs: (guildId: string) => Promise<SeenDlcEntry[]>;
  seedSeenDlcs: (guildId: string, entries: Array<{ gameKey: string; dlcKey: string }>) => Promise<void>;
  disableDlcForChannelError: (guildId: string, channelId: string, message: string) => Promise<MongoWriteResult>;
  reportRollbackFailure?: ReportRollbackFailure;
  isPermanentDiscordError: (err: unknown) => boolean;
  transientErrorMessage: (err: unknown) => string;
  fetchGameDlcs: (deps: DlcSourceDeps, appId: string | number, currencyCode?: string) => Promise<FetchGameDlcsOutcome>;
  dlcSource: DlcSourceDeps;
  sleepIfPositive: (ms: number) => Promise<void>;
  DEFAULT_CURRENCY: string;
  DLC_EMBED_COLOR?: number;
  MAX_DLCS_PER_CYCLE: number;
  DLC_FETCH_CONCURRENCY: number;
  DISCORD_SEND_DELAY_MS: number;
  GUILD_PROCESS_CONCURRENCY: number;
}

export interface DlcNotificationService {
  processGuildDlcs(client: NotificationDiscordClient, guild: DlcGuildDoc, games: readonly GameConfig[], dlcsByGame: Map<string, GameDlc[]>, seen?: readonly SeenDlcEntry[]): Promise<void>;
  checkForDlcs(client: NotificationDiscordClient, games: readonly GameConfig[], shouldAbort?: (() => boolean) | null): Promise<void>;
  seedBaselineDlc(guildId: string, games: readonly GameConfig[]): Promise<void>;
}

export function createDlcNotificationService(deps: DlcNotificationServiceDeps): DlcNotificationService {
  const {
    GuildModel, logger, runConcurrent, resolveOutboundChannel,
    claimSeenDlc, rollbackSeenDlc, loadSeenDlcs, seedSeenDlcs, disableDlcForChannelError, reportRollbackFailure,
    isPermanentDiscordError, transientErrorMessage,
    fetchGameDlcs, dlcSource, sleepIfPositive,
    DEFAULT_CURRENCY, DLC_EMBED_COLOR, MAX_DLCS_PER_CYCLE, DLC_FETCH_CONCURRENCY,
    DISCORD_SEND_DELAY_MS, GUILD_PROCESS_CONCURRENCY
  } = deps;

  const cycleEnvironment: NotificationCycleEnvironment = {
    logger, isPermanentDiscordError, transientErrorMessage, sleepIfPositive, reportRollbackFailure,
    maxEmbedsPerMessage: DISCORD_EMBEDS_PER_MESSAGE,
    sendDelayMs: DISCORD_SEND_DELAY_MS
  };

  async function fetchAllGameDlcsWithStatus(games: readonly GameConfig[], options?: { shouldAbort?: (() => boolean) | null; requireAll?: boolean }): Promise<{ dlcsByGame: Map<string, GameDlc[]>; confirmedKeys: Set<string>; failedKeys: Set<string> }> {
    const dlcsByGame = new Map<string, GameDlc[]>();
    const confirmedKeys = new Set<string>();
    const failedKeys = new Set<string>();
    const fetchable = games.filter(game => Boolean(game && game.key && game.appId != null && String(game.appId).trim()));
    if (!fetchable.length) return { dlcsByGame, confirmedKeys, failedKeys };
    const country = currencyToSteamCountry(DEFAULT_CURRENCY);
    const failures: string[] = [];
    await runConcurrent(fetchable, Math.max(1, DLC_FETCH_CONCURRENCY), async (game) => {
      if (options?.shouldAbort?.()) return;
      const outcome = await fetchGameDlcs(dlcSource, String(game.appId), country);
      if (outcome.status === "ok") {
        confirmedKeys.add(String(game.key));
        if (outcome.dlcs.length) dlcsByGame.set(String(game.key), outcome.dlcs);
      } else {
        failedKeys.add(String(game.key));
        failures.push(`${game.key}:${outcome.status}`);
        logger("WARN", CRON_CONTEXT, `Sursa DLC pentru ${game.key} a raspuns cu status ${outcome.status}`);
      }
    }, {
      errorLogger: (game, err) => {
        failedKeys.add(String(game.key));
        failures.push(`${game.key}:error`);
        logger("WARN", CRON_CONTEXT, `Eroare la preluarea DLC pentru ${game.key}`, transientErrorMessage(err));
      }
    });
    if (options?.requireAll && failures.length > 0) {
      throw new Error(`baseline DLC incomplet: ${failures.length} surse obligatorii neconfirmate (${failures.slice(0, 5).join(", ")})`);
    }
    return { dlcsByGame, confirmedKeys, failedKeys };
  }

  async function fetchAllGameDlcs(games: readonly GameConfig[], options?: { shouldAbort?: (() => boolean) | null; requireAll?: boolean }): Promise<Map<string, GameDlc[]>> {
    return (await fetchAllGameDlcsWithStatus(games, options)).dlcsByGame;
  }

  async function processGuildDlcs(client: NotificationDiscordClient, guild: DlcGuildDoc, games: readonly GameConfig[], dlcsByGame: Map<string, GameDlc[]>, seen?: readonly SeenDlcEntry[]): Promise<void> {
    const guildId = String(guild._id);
    const resolved = await resolveOutboundChannel({
      client,
      guild,
      channelId: guild.dlcChannelId,
      context: CRON_CONTEXT,
      disableFn: disableDlcForChannelError
    });
    if (resolved.abort) return;
    const channel = resolved.channel;

    const watched = resolveWatchedGames(guild.enabledGames, games);
    const candidates = planDlcCandidates(watched, dlcsByGame, CANDIDATE_SAFETY_LIMIT, seen ?? await loadSeenDlcs(guildId));
    if (!candidates.length) return;

    await runGuildNotificationCycle<DlcCandidate>(cycleEnvironment, {
      kind: NOTIFICATION_KIND,
      guildId,
      channel,
      limit: MAX_DLCS_PER_CYCLE,
      candidates,
      identify: candidate => ({
        itemId: `${candidate.gameKey}:${candidate.dlc.dlcKey}`,
        describe: `DLC ${candidate.dlc.dlcKey} pentru ${candidate.gameKey}`,
        history: {
          gameKey: candidate.gameKey,
          title: `DLC nou: ${candidate.dlc.name}`,
          link: candidate.appId ? `https://store.steampowered.com/app/${candidate.appId}` : "",
          itemId: `${candidate.gameKey}:${candidate.dlc.dlcKey}`
        }
      }),
      claim: candidate => claimSeenDlc(guildId, channel.id, candidate.gameKey, candidate.dlc.dlcKey),
      buildEmbed: candidate => buildDlcEmbed(candidate, DLC_EMBED_COLOR),
      releaseClaim: candidate => rollbackSeenDlc(guildId, candidate.gameKey, candidate.dlc.dlcKey),
      disableChannel: reason => disableDlcForChannelError(guildId, channel.id, reason)
    });
  }

  async function checkForDlcs(client: NotificationDiscordClient, games: readonly GameConfig[], shouldAbort: (() => boolean) | null = null): Promise<void> {
    if (shouldAbort?.()) return;
    const guilds = await GuildModel.find({
      dlcSubscribed: true,
      dlcChannelId: { $ne: null },
      dlcInitializing: { $ne: true }
    }).lean();
    if (!guilds.length) return;

    const { dlcsByGame, confirmedKeys, failedKeys } = await fetchAllGameDlcsWithStatus(games, { shouldAbort });
    if (!confirmedKeys.size) return;

    await runConcurrent(guilds, GUILD_PROCESS_CONCURRENCY, async (guild) => {
      if (shouldAbort?.()) return;
      const guildId = String(guild._id);
      const watched = resolveWatchedGames(guild.enabledGames, games);
      const watchedKeys = watched.map(game => String(game.key));
      const seen = await loadSeenDlcs(guildId);
      if (guild.dlcBaselineSeeded !== true && seen.length === 0) {
        if (watched.some(game => failedKeys.has(String(game.key)))) {
          throw new Error("baseline DLC incomplet: cel putin o sursa urmarita nu a fost confirmata");
        }
        logger("INFO", CRON_CONTEXT, `Guild-ul ${guildId} nu are linie de start pentru DLC; o salvez fara sa trimit DLC-urile existente`);
        const entries = collectBaselineDlcEntries(watched, dlcsByGame);
        if (entries.length) await seedSeenDlcs(guildId, entries);
        await GuildModel.updateOne?.({ _id: guildId }, { $set: { dlcBaselineSeeded: true, dlcBaselinedGames: watchedKeys } });
        return;
      }
      const baseline = planActiveGameBaseline(guild.dlcBaselinedGames, watchedKeys, confirmedKeys);
      const entries = collectBaselineDlcEntries(watched.filter(game => baseline.confirmedNow.includes(String(game.key))), dlcsByGame);
      if (entries.length) await seedSeenDlcs(guildId, entries);
      if (baseline.changed) await GuildModel.updateOne?.({ _id: guildId }, { $set: { dlcBaselinedGames: baseline.next } });
      await processGuildDlcs(client, guild, watched.filter(game => !baseline.newlyActive.has(String(game.key))), dlcsByGame, seen);
    }, {
      errorLogger: (guild, err) => logger("WARN", CRON_CONTEXT, `Eroare la procesarea guild-ului ${guild._id}`, transientErrorMessage(err))
    });
  }

  async function seedBaselineDlc(guildId: string, games: readonly GameConfig[]): Promise<void> {
    const dlcsByGame = await fetchAllGameDlcs(games, { requireAll: true });
    const entries = collectBaselineDlcEntries(games, dlcsByGame);
    if (entries.length) await seedSeenDlcs(guildId, entries);
    await GuildModel.updateOne?.({ _id: guildId }, { $set: { dlcBaselineSeeded: true, dlcBaselinedGames: games.map(game => String(game.key)) } });
  }

  return { processGuildDlcs, checkForDlcs, seedBaselineDlc };
}
