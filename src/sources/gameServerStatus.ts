import { dateNow } from "../shared/clock.js";
import { createExpiringMemory } from "../shared/expiringMemory.js";
import { createSharedRequests } from "../shared/sharedRequests.js";
import type { GameConfig } from "../config/configTypes.js";
import type { HttpReq } from "./deals/dealHelpers.js";
import { decodeHostedStatusResponse, decodeStatusPageResponse } from "./responseDecoders.js";
import type { ObserveSource } from "./sourceActivity.js";
import { requestOptionsFor } from "./sourcePolicies.js";

export type GameServerState = "online" | "maintenance" | "degraded" | "unknown";
type ServerStatusProvider = "epic" | "roblox";

export interface ServerStatusReading {
  state: GameServerState;
  description?: string | undefined;
  checkedAt: Date;
}

export type ServerStatusSource = {
  fetchServerStatus: (provider: ServerStatusProvider) => Promise<ServerStatusReading>;
};

const REMEMBERED_FOR_MS = 60_000;

function stateOfIndicator(indicator: string): GameServerState {
  const normalized = indicator.toLowerCase();
  if (normalized === "none") return "online";
  if (normalized.includes("maintenance")) return "maintenance";
  return normalized ? "degraded" : "unknown";
}

function stateOfCode(code: number | undefined): GameServerState {
  if (code === undefined) return "unknown";
  if (code === 100) return "online";
  return code === 200 ? "maintenance" : "degraded";
}

const PROVIDERS = {
  epic: {
    source: "epic-server-status",
    url: "https://status.epicgames.com/api/v2/status.json",
    page: "https://status.epicgames.com/",
    read(raw: unknown) {
      const { status } = decodeStatusPageResponse(raw);
      return { state: stateOfIndicator(status?.indicator ?? ""), description: status?.description };
    }
  },
  roblox: {
    source: "roblox-server-status",
    url: "https://4277980205320394.hostedstatus.com/1.0/status/59db90dbcdeb2f04dadcf16d",
    page: "https://status.roblox.com/",
    read(raw: unknown) {
      const overall = decodeHostedStatusResponse(raw);
      return { state: stateOfCode(overall.status_code), description: overall.status };
    }
  }
} as const;

export function serverStatusProviderOf(game: Pick<GameConfig, "key" | "type">): ServerStatusProvider | null {
  if (game.type === "epic_games") return "epic";
  return game.key === "roblox" ? "roblox" : null;
}

export function serverStatusPageOf(provider: ServerStatusProvider): string {
  return PROVIDERS[provider].page;
}

export function createServerStatusSource(deps: { httpReq: HttpReq; observeSource: ObserveSource }): ServerStatusSource {
  const remembered = createExpiringMemory<ServerStatusReading>({ ttlMs: REMEMBERED_FOR_MS, maxEntries: Object.keys(PROVIDERS).length });
  const sharedRequest = createSharedRequests<ServerStatusReading>();

  async function ask(provider: ServerStatusProvider): Promise<ServerStatusReading> {
    const { source, url, read } = PROVIDERS[provider];
    const reading = await deps.observeSource(source, async () => {
      const response = await deps.httpReq("GET", url, requestOptionsFor("game-server-status"));
      return { ...read(response.data), checkedAt: dateNow() };
    }, ({ state }) => state === "unknown" ? new Error("raspunsul nu contine starea serverelor") : null);
    if (reading.state !== "unknown") remembered.set(provider, reading);
    return reading;
  }

  return {
    fetchServerStatus: async provider => remembered.get(provider) ?? sharedRequest(provider, () => ask(provider))
  };
}
