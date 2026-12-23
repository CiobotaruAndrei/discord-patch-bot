import type { NotificationDiscordClient, OutboxDiscordClient } from "../features/notifications/outboundChannel.js";
import type { DealInfo } from "../sources/sourceTypes.js";
import type { GuildDoc } from "../infra/mongo/modelTypes.js";
import type { ComponentCollector, InteractionMessage } from "../features/command-presentation/paginationTypes.js";
import { valueAt } from "./recordedValuePath.js";
import type { CircuitBreakerStore } from "../sources/updates/circuitBreakerStore.js";

export function makeNotificationDiscordClient(overrides: Partial<NotificationDiscordClient> = {}): NotificationDiscordClient {
  return {
    user: { id: "bot-1" },
    channels: { fetch: async () => null },
    ...overrides
  };
}

export function makeOutboxDiscordClient(overrides: Partial<OutboxDiscordClient> = {}): OutboxDiscordClient {
  return {
    isReady: () => true,
    ...makeNotificationDiscordClient(),
    ...overrides
  };
}

export function makeDealInfo(overrides: Partial<DealInfo> = {}): DealInfo {
  return {
    id: "deal-1",
    title: "Snap Deal",
    store: "Steam",
    link: "https://example.com/deal",
    salePrice: "10.00",
    normalPrice: "20.00",
    savings: 50,
    ...overrides
  };
}

export function makeGuildDoc(overrides: Partial<GuildDoc> = {}): GuildDoc {
  return {
    _id: "guild-1",
    subscribed: true,
    notificationChannelId: "channel-1",
    discountsSubscribed: false,
    discountChannelId: null,
    enabledGames: [],
    ...overrides
  };
}

export interface DiscordInteractionStub {
  commandName: string;
  deferred: boolean;
  replied: boolean;
  guild: { id: string } | null;
  client: OutboxDiscordClient;
  isChatInputCommand: () => boolean;
  reply: (payload: unknown) => Promise<unknown>;
  followUp: (payload: unknown) => Promise<unknown>;
  editReply: (payload: unknown) => Promise<unknown>;
  deferReply: (opts?: unknown) => Promise<unknown>;
  replies: unknown[];
}

export function makeDiscordInteraction(overrides: Partial<Omit<DiscordInteractionStub, "replies">> = {}): DiscordInteractionStub {
  const replies: unknown[] = [];
  const capture = async (payload: unknown) => { replies.push(payload); return { id: "reply" }; };
  return {
    commandName: "ping",
    deferred: false,
    replied: false,
    guild: { id: "guild-1" },
    client: makeOutboxDiscordClient(),
    isChatInputCommand: () => true,
    reply: capture,
    followUp: capture,
    editReply: capture,
    deferReply: async () => undefined,
    replies,
    ...overrides
  };
}

class IdleComponentCollector implements ComponentCollector {
  on(): this {
    return this;
  }

  stop(): void {}
}

export function idleInteractionMessage(): InteractionMessage {
  return {
    edit: async () => undefined,
    createMessageComponentCollector: () => new IdleComponentCollector()
  };
}

export function modalCustomIdOf(modal: unknown): string {
  return String(valueAt(modal, "data", "custom_id") ?? "");
}

export function unusedCircuitBreakerStore(): CircuitBreakerStore {
  const unused = async (): Promise<never> => { throw new Error("circuitBreakerStore nu e folosit in acest test"); };
  return {
    getOrCreate: unused,
    reset: unused,
    registerFailure: unused,
    registerSchemaDrift: unused,
    openCircuit: unused,
    markAlertSent: unused,
    markSchemaDriftAlertSent: unused
  };
}
