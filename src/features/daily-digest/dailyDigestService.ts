import { requiredId } from "../../shared/knownIds.js";
import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { GuildFindModel, GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { RunConcurrent } from "../../shared/concurrencyPort.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { PendingDiscount, PendingUpdate } from "../guild-config/notificationSettingsTypes.js";
import type { NotificationDiscordClient, ResolveOutboundChannelResult } from "../notification-delivery/outboundChannel.js";
import { announcedDigest, announcedDiscount, announcedUpdate } from "../notification-delivery/announcements.js";
import type { SeenUpdateEntry } from "../seen-items/seenRepository.js";
import { DIGEST_PENDING_MAX_AGE_MS, dueDigestDay } from "./dailyDigestSchedule.js";
import { buildDigestMessage, dealLines, takeFitting, updateLine, type DigestLine, type DigestUpdate } from "./dailyDigestContent.js";
import { markDigestSent } from "./digestSettingsRepository.js";
import { cronContextFor, type NotificationKind } from "../../shared/notificationKinds.js";
import { inLanguage } from "../../shared/language/botLanguage.js";

const NOTIFICATION_KIND: NotificationKind = "digest";
const CRON_CONTEXT = cronContextFor(NOTIFICATION_KIND);

export interface DailyDigestServiceDeps {
  GuildModel: GuildFindModel<GuildSettings> & GuildWriteModel;
  logger: LoggerFunction;
  runConcurrent: RunConcurrent;
  resolveOutboundChannel: (options: {
    client: NotificationDiscordClient;
    guild: GuildSettings;
    channelId: string | null | undefined;
    context: string;
    disableFn: (guildId: string, channelId: string, message: string) => Promise<WriteCounts>;
  }) => Promise<ResolveOutboundChannelResult>;
  canAnnounceUpdate: (guildId: string, channelId: string, update: SeenUpdateEntry) => Promise<boolean>;
  seedSeenUpdates: (guildId: string, entries: SeenUpdateEntry[]) => Promise<void>;
  canAnnounceDiscount: (guildId: string, channelId: string, hash: string) => Promise<boolean>;
  seedSeenDiscounts: (guildId: string, hashes: string[]) => Promise<void>;
  disableDigestForChannelError: (guildId: string, channelId: string, message: string) => Promise<WriteCounts>;
  transientErrorMessage: (err: unknown) => string;
  normalizePendingUpdateArray: (value: unknown) => PendingUpdate[];
  normalizePendingDiscountArray: (value: unknown) => PendingDiscount[];
  toEntries: (map: Map<string, unknown> | Record<string, unknown> | undefined) => Array<[string, unknown]>;
  formatPrice: Parameters<typeof dealLines>[2];
  DEFAULT_CURRENCY: string;
  GUILD_PROCESS_CONCURRENCY: number;
  now?: () => Date;
}

function seenEntryOf({ gameKey, update }: DigestUpdate): SeenUpdateEntry {
  return { gameKey, updateId: update.id, publishedAt: update.timestamp, aliasIds: update.aliasIds };
}

function updateAnnouncements({ gameKey, update }: DigestUpdate): string[] {
  return [update.id, ...(update.aliasIds ?? [])].map(id => announcedUpdate(gameKey, id));
}

export function createDailyDigestService(deps: DailyDigestServiceDeps) {
  const { GuildModel, logger, transientErrorMessage } = deps;
  const now = deps.now ?? dateNow;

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

  async function announceable<Item>(lines: readonly DigestLine<Item>[], canAnnounce: (item: Item) => Promise<boolean>): Promise<DigestLine<Item>[]> {
    const allowed: DigestLine<Item>[] = [];
    for (const line of lines) if (await canAnnounce(line.item)) allowed.push(line);
    return allowed;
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
    const updatesToSend = await announceable(updates, item => deps.canAnnounceUpdate(guildId, requiredId(guild.notificationChannelId, "notificationChannelId"), seenEntryOf(item)));
    const dealsToSend = await announceable(deals, item => deps.canAnnounceDiscount(guildId, requiredId(guild.discountChannelId, "discountChannelId"), item.hash));
    const queued = await channel.alreadyQueued([
      ...updatesToSend.flatMap(line => updateAnnouncements(line.item)), ...dealsToSend.map(line => announcedDiscount(line.item.hash)), announcedDigest(day)
    ]);
    const alreadySent = queued.has(announcedDigest(day));
    const freshUpdates = updatesToSend.filter(line => !updateAnnouncements(line.item).some(announcement => queued.has(announcement)));
    const freshDeals = dealsToSend.filter(line => !queued.has(announcedDiscount(line.item.hash)));
    if (!alreadySent && (freshUpdates.length || freshDeals.length)) {
      await channel.send(buildDigestMessage({
        updates: { lines: freshUpdates.map(line => line.text), left: allUpdates.length - updates.length },
        deals: { lines: freshDeals.map(line => line.text), left: allDeals.length - deals.length },
        roleIds: [freshUpdates.length ? guild.notificationRoleId : null, freshDeals.length ? guild.discountRoleId : null],
        day
      }), {
        announces: [...new Set([
          ...freshUpdates.flatMap(line => updateAnnouncements(line.item)), ...freshDeals.map(line => announcedDiscount(line.item.hash)), announcedDigest(day)
        ])]
      });
    }
    const waiting = new Set<unknown>(alreadySent ? [...freshUpdates, ...freshDeals] : []);
    await deps.seedSeenUpdates(guildId, updatesToSend.filter(line => !waiting.has(line)).map(line => seenEntryOf(line.item)));
    await deps.seedSeenDiscounts(guildId, dealsToSend.filter(line => !waiting.has(line)).map(line => line.item.hash));
    await markDigestSent(GuildModel, guildId, channel.id, day);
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
