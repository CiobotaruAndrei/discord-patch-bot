import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { DealInfo, PatchUpdate } from "../../sources/sourceTypes.js";

export type NotificationMode = "compact" | "detailed";

export type NotificationEmbed = object;

export interface PendingUpdate extends PatchUpdate {
  id: string;
  attempts?: number;
  createdAt?: Date | string;
  heldForDigestAt?: Date | null;
}

export interface StoredPendingDiscount extends Omit<PendingDiscount, "snapshot"> {
  snapshot?: unknown;
}

export interface PendingDiscount {
  hash: string;
  snapshot?: DealInfo | null;
  lastSeenAt?: Date | string;
  attempts?: number;
}

export interface LastErrorInfo {
  message?: string;
  channelId?: string | null;
  at?: Date | string | null;
}

export interface PriceAlertRule {
  gameKey: string;
  gameName: string;
  appId?: string;
  aliases?: readonly string[];
  threshold: number;
  currency: CurrencyCode | string;
  armedAt?: Date | string | null;
  triggeredAt?: Date | string | null;
  triggeredStore?: string | null;
  lastObservedPrice?: number | null;
  lastObservedAt?: Date | string | null;
  absentCycles?: number | null;
}
