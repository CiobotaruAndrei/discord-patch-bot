import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import { idIfKnown } from "../../shared/knownIds.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { recordOf } from "../../shared/unknownValues.js";
import { errorMessage, errorCode } from "../../shared/errors.js";
import type { OutboxMessagePayload, OutboxRuntime } from "./outboxTypes.js";
import { notificationKindForContext, DEFAULT_NOTIFICATION_KIND } from "../../shared/notificationKinds.js";
import type { NotificationKind } from "../../shared/notificationKinds.js";
import { tr } from "../../shared/language/botLanguage.js";
import { numberFrom, describeValue } from "../../shared/plainValues.js";

export const DISCORD_PERMANENT_ERROR_CODES = new Set([10003, 10004, 50001, 50013]);

type DisableChannelFn = (guildId: string, channelId: string, message: string) => Promise<unknown> | unknown;

export interface NotificationDiscordClient {
  user?: { id?: string } | null;
  channels: {
    fetch: (channelId: string) => Promise<unknown> | unknown;
  };
}

export type OutboxDiscordClient = NotificationDiscordClient & {
  isReady: () => boolean;
  users?: { send: (userId: string, payload: object) => Promise<unknown> };
};

interface OutboundChannelGuild {
  _id: string | number;
}

interface ResolveOutboundChannelArgs {
  client: NotificationDiscordClient;
  guild: OutboundChannelGuild;
  channelId: string | null | undefined;
  context: string;
  disableFn: DisableChannelFn;
  manual?: boolean;
}

export interface OutboundSendMeta {
  availableAt?: Date;
  itemKey?: string;
  announces?: readonly string[];
}

export interface OutboundChannel {
  id: string;
  alreadyQueued: (announces: readonly string[]) => Promise<ReadonlySet<string>>;
  send: (payload: OutboxMessagePayload, meta?: OutboundSendMeta) => Promise<unknown>;
}

export type ResolveOutboundChannelResult =
  | { abort: true; channel: null }
  | { abort: false; channel: OutboundChannel };

export type EnqueueOutbox = OutboxRuntime["enqueueOutbox"];

export interface OutboundChannelResolverDeps {
  logger: LoggerFunction;
  canSendEmbeds: (channel: unknown, botId: string) => boolean;
  enqueueOutbox: EnqueueOutbox;
  queuedAnnouncements: OutboxRuntime["queuedAnnouncements"];
}

function outboxChannel(
  channelId: string,
  guildId: string,
  kind: NotificationKind,
  { enqueueOutbox, queuedAnnouncements }: Pick<OutboundChannelResolverDeps, "enqueueOutbox" | "queuedAnnouncements">,
  manual?: boolean
): OutboundChannel {
  return {
    id: channelId,
    alreadyQueued: announces => queuedAnnouncements(guildId, announces),
    send: async (payload: OutboxMessagePayload, meta?: OutboundSendMeta) =>
      enqueueOutbox({ guildId, channelId, kind, payload, itemKey: meta?.itemKey, announces: meta?.announces, manual, availableAt: meta?.availableAt })
  };
}

export interface SendTarget {
  id: string;
  send: (payload: DiscordReplyPayload) => Promise<unknown>;
}

export function sendTargetOf(channel: unknown): SendTarget | null {
  const send = asyncMethodOf(channel, "send");
  const id = idIfKnown(recordOf(channel).id);
  return send && id ? { id, send: payload => send(payload) } : null;
}

export function isPermanentDiscordError(err: unknown): boolean {
  return DISCORD_PERMANENT_ERROR_CODES.has(numberFrom(errorCode(err)));
}

export const transientErrorMessage = errorMessage;

async function disableSafely(disableFn: DisableChannelFn, guildId: string, channelId: string, message: string): Promise<void> {
  await Promise.resolve(disableFn(guildId, channelId, message)).catch(() => null);
}

export function createOutboundChannelResolver({ logger, canSendEmbeds, enqueueOutbox, queuedAnnouncements }: OutboundChannelResolverDeps) {
  return async function resolveOutboundChannel({
    client,
    guild,
    channelId,
    context,
    disableFn,
    manual
  }: ResolveOutboundChannelArgs): Promise<ResolveOutboundChannelResult> {
    if (!channelId) {
      logger("WARN", context, `Guild ${guild._id} fara canal configurat pentru acest tip de notificari, sar peste ciclu`);
      return { channel: null, abort: true };
    }
    const botId = client.user?.id;
    if (!botId) {
      logger("WARN", context, `Clientul Discord nu e ready (fara user) pentru guild ${guild._id}, sar peste ciclu`);
      return { channel: null, abort: true };
    }
    let channel: unknown | null = null;
    try {
      channel = await client.channels.fetch(channelId);
    } catch (err) {
      if (isPermanentDiscordError(err)) {
        const reason = tr`Discord cod ${describeValue(errorCode(err))}: ${transientErrorMessage(err)}`;
        await disableSafely(disableFn, String(guild._id), channelId, reason);
        logger("WARN", context, `Disable pentru guild ${guild._id} - eroare permanenta la fetch canal`, reason);
        return { channel: null, abort: true };
      }
      logger("WARN", context, `Eroare tranzitorie la fetch canal pentru guild ${guild._id}, sar peste ciclu`, transientErrorMessage(err));
      return { channel: null, abort: true };
    }

    if (!channel) {
      const reason = tr`Canal inexistent (probabil sters).`;
      await disableSafely(disableFn, String(guild._id), channelId, reason);
      logger("WARN", context, `Disable pentru guild ${guild._id} - ${reason}`);
      return { channel: null, abort: true };
    }

    if (!canSendEmbeds(channel, botId) || !sendTargetOf(channel)) {
      const message = tr`Canal invalid sau fara permisiuni View Channel/Send Messages/Embed Links.`;
      await disableSafely(disableFn, String(guild._id), channelId, message);
      logger("WARN", context, `${message} Guild ${guild._id}`);
      return { channel: null, abort: true };
    }

    const kind = notificationKindForContext(context) ?? DEFAULT_NOTIFICATION_KIND;
    return { channel: outboxChannel(channelId, String(guild._id), kind, { enqueueOutbox, queuedAnnouncements }, manual), abort: false };
  };
}
