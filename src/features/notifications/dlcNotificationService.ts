"use strict";

import type { MongoWriteOutcome } from "../../types.js";
import type { RunConcurrent } from "../../shared/concurrencyPort.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { NotificationDiscordClient, ResolveOutboundChannelResult } from "./outboundChannel.js";
import type { GameDlc, DlcSourceDeps, FetchGameDlcsOutcome } from "../command-handlers/dlcSourceService.js";
import { currencyToSteamCountry } from "../command-handlers/dlcSourceService.js";
import type { SteamAppDetailsSummary } from "../../sources/sourceApis.js";
import { planDlcCandidates, buildDlcEmbed, dlcStoreUrl, collectBaselineDlcEntries, type DlcCandidate } from "./dlcNotificationPlanner.js";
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
  currency?: string | null;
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
  fetchSteamPriceDetails: (appId: string | number, currencyCode?: string) => Promise<SteamAppDetailsSummary | null>;
  dlcSource: DlcSourceDeps;
  sleepIfPositive: (ms: number) => Promise<void>;
  DEFAULT_CURRENCY: string;
  DLC_EMBED_COLOR?: number;
  MAX_DLCS_PER_CYCLE: number;
  DLC_FETCH_CONCURRENCY: number;
  DISCORD_SEND_DELAY_MS: number;
  GUILD_PROCESS_CONCURRENCY: number;
}

type LocalPriceCache = Map<string, Promise<string | null>>;

export interface DlcNotificationService {
  processGuildDlcs(client: NotificationDiscordClient, guild: DlcGuildDoc, games: readonly GameConfig[], dlcsByGame: Map<string, GameDlc[]>, seen?: readonly SeenDlcEntry[], localPrices?: LocalPriceCache): Promise<void>;
  checkForDlcs(client: NotificationDiscordClient, games: readonly GameConfig[], shouldAbort?: (() => boolean) | null): Promise<void>;
  seedBaselineDlc(guildId: string, games: readonly GameConfig[]): Promise<readonly string[]>;
}

interface FetchedDlcs {
  dlcsByGame: Map<string, GameDlc[]>;
  confirmedKeys: Set<string>;
  failedKeys: Set<string>;
}

export function createDlcNotificationService(deps: DlcNotificationServiceDeps): DlcNotificationService {
  const {
    GuildModel, logger, runConcurrent, resolveOutboundChannel,
    claimSeenDlc, rollbackSeenDlc, loadSeenDlcs, seedSeenDlcs, disableDlcForChannelError, reportRollbackFailure,
    isPermanentDiscordError, transientErrorMessage,
    fetchGameDlcs, fetchSteamPriceDetails, dlcSource, sleepIfPositive,
    DEFAULT_CURRENCY, DLC_EMBED_COLOR, MAX_DLCS_PER_CYCLE, DLC_FETCH_CONCURRENCY,
    DISCORD_SEND_DELAY_MS, GUILD_PROCESS_CONCURRENCY
  } = deps;

  const cycleEnvironment: NotificationCycleEnvironment = {
    logger, isPermanentDiscordError, transientErrorMessage, sleepIfPositive, reportRollbackFailure,
    maxEmbedsPerMessage: DISCORD_EMBEDS_PER_MESSAGE,
    sendDelayMs: DISCORD_SEND_DELAY_MS
  };

  async function fetchAllGameDlcsWithStatus(games: readonly GameConfig[], options?: { shouldAbort?: (() => boolean) | null }): Promise<FetchedDlcs> {
    const dlcsByGame = new Map<string, GameDlc[]>();
    const confirmedKeys = new Set<string>();
    const failedKeys = new Set<string>();
    const fetchable = games.filter(game => Boolean(game && game.key && game.appId != null && String(game.appId).trim()));
    if (!fetchable.length) return { dlcsByGame, confirmedKeys, failedKeys };
    const country = currencyToSteamCountry(DEFAULT_CURRENCY);
    await runConcurrent(fetchable, Math.max(1, DLC_FETCH_CONCURRENCY), async (game) => {
      if (options?.shouldAbort?.()) return;
      const outcome = await fetchGameDlcs(dlcSource, String(game.appId), country);
      if (outcome.status === "ok") {
        confirmedKeys.add(String(game.key));
        if (outcome.dlcs.length) dlcsByGame.set(String(game.key), outcome.dlcs);
      } else {
        failedKeys.add(String(game.key));
        logger("WARN", CRON_CONTEXT, `Sursa DLC pentru ${game.key} a raspuns cu status ${outcome.status}`);
      }
    }, {
      errorLogger: (game, err) => {
        failedKeys.add(String(game.key));
        logger("WARN", CRON_CONTEXT, `Eroare la preluarea DLC pentru ${game.key}`, transientErrorMessage(err));
      }
    });
    return { dlcsByGame, confirmedKeys, failedKeys };
  }

  async function saveStartLine(guildId: string, games: readonly GameConfig[], fetched: FetchedDlcs): Promise<readonly string[]> {
    const pending = games.filter(game => fetched.failedKeys.has(String(game.key)));
    const settled = games.filter(game => fetched.confirmedKeys.has(String(game.key)));
    if (pending.length > 0 && settled.length === 0) {
      throw new Error(`baseline DLC imposibil: nicio sursa nu a raspuns (${pending.slice(0, 5).map(game => game.key).join(", ")})`);
    }
    const entries = collectBaselineDlcEntries(settled, fetched.dlcsByGame);
    if (entries.length) await seedSeenDlcs(guildId, entries);
    await GuildModel.updateOne?.({ _id: guildId }, { $set: { dlcBaselineSeeded: true, dlcBaselinedGames: settled.map(game => String(game.key)) } });
    return pending.map(game => game.name);
  }

  async function readLocalPrice(dlcKey: string, currency: string): Promise<string | null> {
    const details = await fetchSteamPriceDetails(dlcKey, currency).catch(error => {
      logger("WARN", CRON_CONTEXT, `Pretul DLC ${dlcKey} in ${currency} nu a putut fi citit; ramane pretul din ${DEFAULT_CURRENCY}`, transientErrorMessage(error));
      return null;
    });
    const price = details?.price_overview;
    if (!price?.final_formatted) return null;
    return price.discount_percent > 0 ? `${price.final_formatted} (-${price.discount_percent}%)` : price.final_formatted;
  }

  async function withGuildCurrency(candidates: DlcCandidate[], currency: string, localPrices: LocalPriceCache): Promise<DlcCandidate[]> {
    if (!currency || currency === DEFAULT_CURRENCY) return candidates;
    const localized = await Promise.all(candidates.slice(0, MAX_DLCS_PER_CYCLE).map(async candidate => {
      const { dlcKey } = candidate.dlc;
      if (!/^\d+$/.test(dlcKey)) return candidate;
      const cacheKey = `${dlcKey}:${currency}`;
      const pending = localPrices.get(cacheKey) ?? readLocalPrice(dlcKey, currency);
      localPrices.set(cacheKey, pending);
      const price = await pending;
      return price ? { ...candidate, dlc: { ...candidate.dlc, price } } : candidate;
    }));
    return [...localized, ...candidates.slice(MAX_DLCS_PER_CYCLE)];
  }

  async function processGuildDlcs(client: NotificationDiscordClient, guild: DlcGuildDoc, games: readonly GameConfig[], dlcsByGame: Map<string, GameDlc[]>, seen?: readonly SeenDlcEntry[], localPrices: LocalPriceCache = new Map()): Promise<void> {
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
    const planned = planDlcCandidates(watched, dlcsByGame, CANDIDATE_SAFETY_LIMIT, seen ?? await loadSeenDlcs(guildId));
    if (!planned.length) return;
    const candidates = await withGuildCurrency(planned, String(guild.currency || DEFAULT_CURRENCY), localPrices);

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
          link: dlcStoreUrl(candidate),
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

    const fetched = await fetchAllGameDlcsWithStatus(games, { shouldAbort });
    const { dlcsByGame, confirmedKeys } = fetched;
    if (!confirmedKeys.size) return;
    const localPrices: LocalPriceCache = new Map();

    await runConcurrent(guilds, GUILD_PROCESS_CONCURRENCY, async (guild) => {
      if (shouldAbort?.()) return;
      const guildId = String(guild._id);
      const watched = resolveWatchedGames(guild.enabledGames, games);
      const watchedKeys = watched.map(game => String(game.key));
      const seen = await loadSeenDlcs(guildId);
      if (guild.dlcBaselineSeeded !== true && seen.length === 0) {
        logger("INFO", CRON_CONTEXT, `Guild-ul ${guildId} nu are linie de start pentru DLC; o salvez fara sa trimit DLC-urile existente`);
        await saveStartLine(guildId, watched, fetched);
        return;
      }
      const baseline = planActiveGameBaseline(guild.dlcBaselinedGames, watchedKeys, confirmedKeys);
      const entries = collectBaselineDlcEntries(watched.filter(game => baseline.confirmedNow.includes(String(game.key))), dlcsByGame);
      if (entries.length) await seedSeenDlcs(guildId, entries);
      if (baseline.changed) await GuildModel.updateOne?.({ _id: guildId }, { $set: { dlcBaselinedGames: baseline.next } });
      await processGuildDlcs(client, guild, watched.filter(game => !baseline.newlyActive.has(String(game.key))), dlcsByGame, seen, localPrices);
    }, {
      errorLogger: (guild, err) => logger("WARN", CRON_CONTEXT, `Eroare la procesarea guild-ului ${guild._id}`, transientErrorMessage(err))
    });
  }

  async function seedBaselineDlc(guildId: string, games: readonly GameConfig[]): Promise<readonly string[]> {
    return saveStartLine(guildId, games, await fetchAllGameDlcsWithStatus(games));
  }

  return { processGuildDlcs, checkForDlcs, seedBaselineDlc };
}
