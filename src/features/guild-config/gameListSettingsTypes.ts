export interface WatchlistGameSuggestionEntry {
  gameName: string;
  createdBy: string;
  createdAt: Date | string;
}

export interface FutureReleaseGameEntry {
  gameName: string;
  addedBy: string;
  addedAt: Date | string;
  releaseDate?: string;
  manualReleaseDate?: string;
  preorderPrice?: string;
  sourceAppId?: string | undefined;
  baselineDone?: boolean;
  notifiedThresholdDays?: number[];
  preorderSeen?: boolean;
  observedPreorderPrice?: string | null;
  stateRevision?: number;
  lastCheckedAt?: Date | string | null;
}
