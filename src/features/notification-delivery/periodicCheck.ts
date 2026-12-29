import type { GameConfig } from "../../config/configTypes.js";
import type { NotificationDiscordClient } from "./outboundChannel.js";

export interface PeriodicCheckClient extends NotificationDiscordClient {
  users?: { send(userId: string, payload: object): Promise<unknown> };
}

export interface PeriodicCheckCycle {
  client: PeriodicCheckClient;
  games: readonly GameConfig[];
  shouldAbort: () => boolean;
}

export interface PeriodicCheck {
  label: string;
  queues?: "fills" | "reads";
  skippedWhenBehind?: boolean;
  run(cycle: PeriodicCheckCycle): Promise<unknown>;
}
