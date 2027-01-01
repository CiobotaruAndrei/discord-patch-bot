"use strict";

import { isOneOf } from "./unknownValues.js";
import type { ExactKeys, Proven } from "./dependencyKeyContract.js";

interface DirectSubscriptionGate {
  mode: "direct";
  enabledField: string;
  channelField: string;
}

interface RoutedSubscriptionGate {
  mode: "routed";
  enabledField: string;
  channelField: string;
  routeField: string;
}

type SubscriptionGate = DirectSubscriptionGate | RoutedSubscriptionGate;

interface NotificationKindDescriptor {
  cronContext: string;
  subscription: SubscriptionGate;
  queuedWhileAny?: readonly string[];
}

export const NOTIFICATION_KIND_REGISTRY = {
  update: {
    cronContext: "CRON_UPDATES",
    subscription: { mode: "direct", enabledField: "subscribed", channelField: "notificationChannelId" }
  },
  discount: {
    cronContext: "CRON_DISCOUNTS",
    subscription: { mode: "direct", enabledField: "discountsSubscribed", channelField: "discountChannelId" }
  },
  youtube: {
    cronContext: "CRON_YOUTUBE",
    subscription: {
      mode: "routed",
      enabledField: "youtubeNotificationsEnabled",
      channelField: "youtubeNotificationChannelId",
      routeField: "youtubeChannelRoutes.discordChannelIds"
    }
  },
  "future-release": {
    cronContext: "CRON_FUTURE_RELEASE",
    subscription: { mode: "direct", enabledField: "futureReleaseSubscribed", channelField: "futureReleaseChannelId" }
  },
  dlc: {
    cronContext: "CRON_DLC",
    subscription: { mode: "direct", enabledField: "dlcSubscribed", channelField: "dlcChannelId" }
  },
  digest: {
    cronContext: "CRON_DIGEST",
    subscription: { mode: "direct", enabledField: "digestEnabled", channelField: "digestChannelId" },
    queuedWhileAny: ["subscribed", "discountsSubscribed"]
  }
} as const satisfies Record<string, NotificationKindDescriptor>;

export type NotificationKind = keyof typeof NOTIFICATION_KIND_REGISTRY;

export const NOTIFICATION_KINDS = ["update", "discount", "youtube", "future-release", "dlc", "digest"] as const satisfies readonly NotificationKind[];

export const PERSONAL_ALERT_KIND = "personal-price-alert";

export const OUTBOX_KINDS = [...NOTIFICATION_KINDS, PERSONAL_ALERT_KIND] as const;

export const DEAD_LETTER_KINDS = [...NOTIFICATION_KINDS, "price-alert"] as const;

export type DeadLetterKind = (typeof DEAD_LETTER_KINDS)[number];

export type NotificationKindsComplete = Proven<ExactKeys<typeof NOTIFICATION_KIND_REGISTRY, typeof NOTIFICATION_KINDS>>;

export const DEFAULT_NOTIFICATION_KIND: NotificationKind = "update";

function isNotificationKind(value: unknown) {
  return isOneOf(NOTIFICATION_KINDS, value);
}

export function notificationKindOr(value: unknown, fallback: NotificationKind = DEFAULT_NOTIFICATION_KIND): NotificationKind {
  return isNotificationKind(value) ? value : fallback;
}
export function cronContextFor(kind: NotificationKind): string {
  return NOTIFICATION_KIND_REGISTRY[kind].cronContext;
}

export function notificationKindForContext(context: string): NotificationKind | undefined {
  return NOTIFICATION_KINDS.find(kind => NOTIFICATION_KIND_REGISTRY[kind].cronContext === context);
}

type RegisteredGate = (typeof NOTIFICATION_KIND_REGISTRY)[NotificationKind]["subscription"];
type RoutedGate = Extract<RegisteredGate, { mode: "routed" }>;
type SubscriptionCondition = { [Field in RegisteredGate["enabledField" | "channelField"] | RoutedGate["routeField"]]?: string | boolean };
type QueuedCondition = { [Field in (typeof NOTIFICATION_KIND_REGISTRY)["digest"]["queuedWhileAny"][number]]?: boolean };
type SubscriptionFilter = { _id: string; $or?: (SubscriptionCondition | QueuedCondition)[] } & SubscriptionCondition;

interface SubscriptionFilterInput {
  kind: NotificationKind;
  guildId: string;
  channelId: string;
  manual?: boolean | undefined;
}

export function queuedMessageFilterFor(input: SubscriptionFilterInput): SubscriptionFilter {
  const descriptor = NOTIFICATION_KIND_REGISTRY[input.kind];
  return "queuedWhileAny" in descriptor
    ? { _id: input.guildId, $or: descriptor.queuedWhileAny.map(field => ({ [field]: true })) }
    : subscriptionFilterFor(input);
}

export function subscriptionFilterFor(input: SubscriptionFilterInput): SubscriptionFilter {
  const gate = NOTIFICATION_KIND_REGISTRY[input.kind].subscription;
  if (gate.mode === "routed") {
    return {
      _id: input.guildId,
      ...(input.manual ? {} : { [gate.enabledField]: true }),
      $or: [{ [gate.channelField]: input.channelId }, { [gate.routeField]: input.channelId }]
    };
  }
  return { _id: input.guildId, [gate.enabledField]: true, [gate.channelField]: input.channelId };
}
