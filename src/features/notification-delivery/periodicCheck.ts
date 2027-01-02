import type { GameConfig } from "../../config/configTypes.js";
import type { NotificationDiscordClient } from "./outboundChannel.js";

export const HOURLY_CHECK_MS = 60 * 60 * 1000;

export interface PeriodicCheckClient extends NotificationDiscordClient {
}

export interface PeriodicCheckCycle {
  client: PeriodicCheckClient;
  games: readonly GameConfig[];
  shouldAbort: () => boolean;
}

export interface PeriodicCheck {
  label: string;
  queues?: "fills" | "reads";
  minIntervalMs?: number;
  run: (cycle: PeriodicCheckCycle) => Promise<unknown>;
}
