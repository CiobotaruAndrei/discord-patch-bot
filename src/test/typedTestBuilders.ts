import type { NotificationDiscordClient, OutboxDiscordClient } from "../features/notification-delivery/outboundChannel.js";
import type { DealInfo } from "../sources/sourceTypes.js";
import type { ComponentCollector, InteractionMessage } from "../features/command-presentation/paginationTypes.js";
import { valueAt } from "./recordedValuePath.js";
import type { CircuitBreakerStore } from "../sources/updates/circuitBreakerStore.js";
import { textFrom } from "../shared/plainValues.js";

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
}class IdleComponentCollector implements ComponentCollector {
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
  return textFrom(valueAt(modal, "data", "custom_id"));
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
