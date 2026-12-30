import type { PriceAlertRule } from "../guild-config/notificationSettingsTypes.js";

export const announcedUpdate = (gameKey: string, updateId: string): string => `update:${gameKey}:${updateId}`;
export const announcedDiscount = (hash: string): string => `discount:${hash}`;
export const announcedDlc = (gameKey: string, dlcKey: string): string => `dlc:${gameKey}:${dlcKey}`;
export const announcedDigest = (day: string): string => `digest:${day}`;
export const announcedVideo = (channelId: string, videoId: string, destinationId: string): string => `youtube:${channelId}:${videoId}:${destinationId}`;

export function announcedPriceAlert({ gameKey, currency, threshold, armedAt }: Pick<PriceAlertRule, "gameKey" | "currency" | "threshold" | "armedAt">): string {
  return `price-alert:${gameKey}:${currency}:${threshold}:${armedAt ? new Date(armedAt).getTime() : 0}`;
}
