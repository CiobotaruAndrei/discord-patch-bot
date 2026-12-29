import type { GameConfig } from "../../config/configTypes.js";
import type { RunConcurrent } from "../../shared/concurrencyPort.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { PendingDiscount, PendingUpdate } from "../guild-config/notificationSettingsTypes.js";
import type { NotificationDiscordClient, ResolveOutboundChannelResult } from "../notification-delivery/outboundChannel.js";
import type { ReportRollbackFailure } from "../notification-delivery/rollbackReporter.js";
import { rollbackOrReport } from "../notification-delivery/rollbackReporter.js";
import { DIGEST_PENDING_MAX_AGE_MS, dueDigestDay } from "./dailyDigestSchedule.js";
import { buildDigestMessage, dealLines, takeFitting, updateLine, type DigestLine, type DigestUpdate } from "./dailyDigestContent.js";
import { markDigestSent } from "./digestSettingsRepository.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";
import { cronContextFor, type NotificationKind } from "../../shared/notificationKinds.js";
import { inLanguage } from "../../shared/language/botLanguage.js";

const NOTIFICATION_KIND: NotificationKind = "digest";
const CRON_CONTEXT = cronContextFor(NOTIFICATION_KIND);

type SeenWrite = Promise<WriteCounts>;

export interface DailyDigestServiceDeps {
  GuildModel: {
    find(filter: Record<string, unknown>): { lean(): Promise<GuildSettings[]> };
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<WriteCounts>;
  };
  logger: (level: string, context: string, message: string, meta?: unknown) => void;
  runConcurrent: RunConcurrent;
  resolveOutboundChannel: (options: {
    client: NotificationDiscordClient;
    guild: GuildSettings;
    channelId: string | null | undefined;
    context: string;
    disableFn: (guildId: string, channelId: string, message: string) => Promise<WriteCounts>;
  }) => Promise<ResolveOutboundChannelResult>;
  claimSeenUpdate: (guildId: string, channelId: string, gameKey: string, updateId: string, publishedAt?: string | Date | null, aliasIds?: readonly string[]) => SeenWrite;
  rollbackSeenUpdate: (guildId: string, gameKey: string, updateId: string, aliasIds?: readonly string[]) => SeenWrite;
  claimSeenDiscount: (guildId: string, channelId: string, hash: string) => SeenWrite;
  rollbackSeenDiscount: (guildId: string, hash: string) => SeenWrite;
  disableDigestForChannelError: (guildId: string, channelId: string, message: string) => SeenWrite;
  reportRollbackFailure?: ReportRollbackFailure;
  isPermanentDiscordError: (err: unknown) => boolean;
  transientErrorMessage: (err: unknown) => string;
  normalizePendingUpdateArray: (value: unknown) => PendingUpdate[];
  normalizePendingDiscountArray: (value: unknown) => PendingDiscount[];
  toEntries: (map: Map<string, unknown> | Record<string, unknown> | undefined) => Array<[string, unknown]>;
  formatPrice: Parameters<typeof dealLines>[2];
  DEFAULT_CURRENCY: string;
  GUILD_PROCESS_CONCURRENCY: number;
  now?: () => Date;
}

interface Release {
  itemId: string;
  undo: () => Promise<unknown>;
}

export function createDailyDigestService(deps: DailyDigestServiceDeps) {
  const { GuildModel, logger, transientErrorMessage } = deps;
  const now = deps.now ?? (() => new Date());

  function pendingUpdateLines(guild: GuildSettings, gameNames: ReadonlyMap<string, string>, at: Date): DigestLine<DigestUpdate>[] {
    if (guild.subscribed !== true || !guild.notificationChannelId) return [];
    const watched = guild.enabledGames?.length ? new Set(guild.enabledGames) : null;
    return deps.toEntries(guild.pendingUpdates)
      .filter(([gameKey]) => !watched || watched.has(gameKey))
      .flatMap(([gameKey, items]) => deps.normalizePendingUpdateArray(items)
        .filter(update => at.getTime() - new Date(update.createdAt ?? at).getTime() <= DIGEST_PENDING_MAX_AGE_MS)
        .map(update => updateLine({ gameKey, update }, gameNames.get(gameKey))));
  }

  function pendingDealLines(guild: GuildSettings): DigestLine<PendingDiscount>[] {
    if (guild.discountsSubscribed !== true || !guild.discountChannelId) return [];
    return dealLines(deps.normalizePendingDiscountArray(guild.pendingDiscounts), String(guild.currency || deps.DEFAULT_CURRENCY), deps.formatPrice);
  }

  async function claimLines<Item>(
    lines: readonly DigestLine<Item>[],
    claim: (item: Item) => SeenWrite,
    release: (item: Item) => Release,
    releases: Release[]
  ): Promise<string[]> {
    const claimed: string[] = [];
    for (const line of lines) {
      if (!matchedDocument(await claim(line.item))) continue;
      releases.push(release(line.item));
      claimed.push(line.text);
    }
    return claimed;
  }

  async function markSent(guildId: string, channelId: string, day: string): Promise<void> {
    await markDigestSent(GuildModel, guildId, channelId, day);
  }

  async function sendDigest(client: NotificationDiscordClient, guild: GuildSettings, day: string, gameNames: ReadonlyMap<string, string>, at: Date): Promise<void> {
    const guildId = String(guild._id);
    const { channel, abort } = await deps.resolveOutboundChannel({
      client, guild, channelId: guild.digestChannelId, context: CRON_CONTEXT, disableFn: deps.disableDigestForChannelError
    });
    if (abort) return;

    const allUpdates = pendingUpdateLines(guild, gameNames, at);
    const allDeals = pendingDealLines(guild);
    const updates = takeFitting(allUpdates);
    const deals = takeFitting(allDeals);
    const releases: Release[] = [];
    try {
      const updateTexts = await claimLines(
        updates,
        ({ gameKey, update }) => deps.claimSeenUpdate(guildId, String(guild.notificationChannelId), gameKey, update.id, update.timestamp, update.aliasIds),
        ({ gameKey, update }) => ({ itemId: `${gameKey}:${update.id}`, undo: () => deps.rollbackSeenUpdate(guildId, gameKey, update.id, update.aliasIds) }),
        releases
      );
      const dealTexts = await claimLines(
        deals,
        item => deps.claimSeenDiscount(guildId, String(guild.discountChannelId), item.hash),
        item => ({ itemId: item.hash, undo: () => deps.rollbackSeenDiscount(guildId, item.hash) }),
        releases
      );
      if (updateTexts.length || dealTexts.length) {
        await channel.send(buildDigestMessage({
          updates: { lines: updateTexts, left: allUpdates.length - updates.length },
          deals: { lines: dealTexts, left: allDeals.length - deals.length },
          roleIds: [updateTexts.length ? guild.notificationRoleId : null, dealTexts.length ? guild.discountRoleId : null],
          day
        }));
      }
    } catch (err: unknown) {
      for (const { itemId, undo } of releases) {
        await rollbackOrReport(undo, logger, { guildId, kind: NOTIFICATION_KIND, itemId }, deps.reportRollbackFailure);
      }
      if (!deps.isPermanentDiscordError(err)) throw err;
      await deps.disableDigestForChannelError(guildId, channel.id, transientErrorMessage(err));
      return;
    }
    await markSent(guildId, channel.id, day);
  }

  async function checkForDailyDigests(client: NotificationDiscordClient, games: readonly GameConfig[], shouldAbort: (() => boolean) | null = null): Promise<void> {
    if (shouldAbort?.()) return;
    const at = now();
    const guilds = await GuildModel.find({ digestEnabled: true, digestChannelId: { $ne: null } }).lean();
    const due = guilds.flatMap(guild => {
      const day = dueDigestDay(guild, at);
      return day ? [{ guild, day }] : [];
    });
    if (!due.length) return;
    const gameNames = new Map(games.map(game => [String(game.key), game.name]));
    await deps.runConcurrent(due, deps.GUILD_PROCESS_CONCURRENCY, async ({ guild, day }) => {
      if (!shouldAbort?.()) await inLanguage(guild.language, () => sendDigest(client, guild, day, gameNames, at));
    }, {
      errorLogger: ({ guild }, err) => logger("WARN", CRON_CONTEXT, `Rezumatul zilnic nu a putut fi trimis pentru guild ${guild._id}; se reincearca la verificarea urmatoare`, transientErrorMessage(err))
    });
  }

  return { checkForDailyDigests };
}
