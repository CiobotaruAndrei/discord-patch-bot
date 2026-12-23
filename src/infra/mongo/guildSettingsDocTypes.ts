export interface PendingUpdateEntry {
  id: string;
  title?: string;
  link?: string;
  excerpt?: string;
  thumbnail?: string | null;
  image?: string | null;
  timestamp?: string;
  createdAt?: Date;
  attempts?: number;
}

export interface PendingDiscountEntry {
  hash: string;
  snapshot?: unknown;
  lastSeenAt?: Date;
  attempts?: number;
}

export interface NotificationLastError {
  message?: string;
  channelId?: string | null;
  at?: Date | null;
}

export interface WatchlistGameSuggestionEntry {
  gameName: string;
  createdBy: string;
  createdAt: Date;
}

export interface FutureReleaseGameEntry {
  gameName: string;
  addedBy: string;
  addedAt: Date;
  releaseDate?: string;
  manualReleaseDate?: string;
  preorderPrice?: string;
  sourceAppId?: string;
  baselineDone?: boolean;
  notifiedThresholdDays?: number[];
  preorderSeen?: boolean;
  observedPreorderPrice?: string | null;
  stateRevision?: number;
  lastCheckedAt?: Date | null;
}

export interface AdminCommandAccessConfig {
  mode: "role" | "role-or-higher";
  roleId: string;
  updatedBy: string;
  updatedAt: Date;
}

export interface GuildDoc {
  _id: string;
  subscribed?: boolean;
  notificationChannelId?: string | null;
  pendingUpdates?: Map<string, PendingUpdateEntry[]> | Record<string, PendingUpdateEntry[]>;
  discountsSubscribed?: boolean;
  discountChannelId?: string | null;
  pendingDiscounts?: PendingDiscountEntry[];
  minDiscountPercent?: number;
  includeFreeGames?: boolean;
  includePaidDiscounts?: boolean;
  notificationMode?: "compact" | "detailed";
  updateMessageTemplate?: string | null;
  discountMessageTemplate?: string | null;
  currency?: string;
  outboxRecoveryVerify?: boolean;
  lastProcessedGameKey?: string | null;
  seenHashVersionUpdates?: number;
  seenHashVersionDiscounts?: number;
  updatesInitializing?: boolean;
  updatesActivationId?: string | null;
  updatesLastError?: NotificationLastError;
  discountsInitializing?: boolean;
  discountsActivationId?: string | null;
  discountsLastError?: NotificationLastError;
  enabledGames?: string[];
  commandSnoozes?: Map<string, Date> | Record<string, Date>;
  enabledStores?: string[];
  maxAbsolutePrice?: number;
  notificationRoleId?: string | null;
  discountRoleId?: string | null;
  adminAlertChannelId?: string | null;
  priceAlerts?: Array<{
    gameKey: string;
    gameName: string;
    appId?: string;
    aliases?: string[];
    threshold: number;
    currency: string;
    triggeredAt?: Date | null;
    lastObservedPrice?: number | null;
    lastObservedAt?: Date | null;
    absentCycles?: number;
  }>;
  watchlistGameSuggestions?: WatchlistGameSuggestionEntry[];
  adminCommandAccess?: AdminCommandAccessConfig | null;
  adminCommandAccessByCommand?: Record<string, AdminCommandAccessConfig | null | undefined>;
  playerCountSubscribed?: boolean;
  playerCountChannelId?: string | null;
  playerCountGames?: string[];
  playerCountInitializing?: boolean;
  playerCountActivationId?: string | null;
  gameAliases?: Map<string, string[]> | Record<string, string[]>;
  timezone?: string;
  dlcSubscribed?: boolean;
  dlcChannelId?: string | null;
  dlcInitializing?: boolean;
  dlcActivationId?: string | null;
  dlcBaselineSeeded?: boolean;
  dlcBaselinedGames?: string[];
  updatesBaselinedGames?: string[];
  dlcLastError?: NotificationLastError;
  permissionRequestChannelId?: string | null;
  antiRaidAlertChannelId?: string | null;
  antiRaidThresholds?: Record<string, unknown> | null;
  antiRaidEnabled?: boolean;
  antiRaidDryRunEnabled?: boolean;
  adAlertChannelId?: string | null;
  adProtectionEnabled?: boolean;
  moderationGuardEnabled?: boolean;
}
