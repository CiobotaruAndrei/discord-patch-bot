import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { errorCode, errorMessage } from "../../shared/errors.js";
import { numberFrom } from "../../shared/plainValues.js";

export const DEPARTED_GUILD_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const NOT_A_MEMBER_CODES = new Set([10004, 50001]);

export interface DepartedGuildStore {
  knownGuildIds: () => Promise<ReadonlySet<string>>;
  departures: () => Promise<ReadonlyMap<string, Date>>;
  markDeparted: (guildIds: readonly string[], leftAt: Date) => Promise<void>;
  forgetDepartures: (guildIds: readonly string[]) => Promise<void>;
  eraseGuild: (guildId: string) => Promise<void>;
}

interface GuildMembershipClient {
  isReady: () => boolean;
  guilds?: {
    cache: { values: () => Iterable<{ id: string }> };
    fetch?: (guildId: string) => Promise<unknown>;
  };
}

interface DepartedGuildCleanupDeps {
  store: DepartedGuildStore;
  client: GuildMembershipClient;
  logger: LoggerFunction;
  now?: () => Date;
}

const LOG_CONTEXT = "DEPARTED_GUILDS";

export function createDepartedGuildCleanup({ store, client, logger, now = dateNow }: DepartedGuildCleanupDeps) {
  async function membershipOf(guildId: string): Promise<"member" | "gone" | "unknown"> {
    if (!client.guilds?.fetch) return "unknown";
    try {
      await client.guilds.fetch(guildId);
      return "member";
    } catch (err: unknown) {
      if (NOT_A_MEMBER_CODES.has(numberFrom(errorCode(err)))) return "gone";
      logger("WARN", LOG_CONTEXT, `Nu am putut confirma plecarea de pe serverul ${guildId}; datele raman pana la verificarea urmatoare`, errorMessage(err));
      return "unknown";
    }
  }

  return async function reconcileDepartedGuilds(signal?: AbortSignal): Promise<void> {
    if (!client.isReady()) return;
    const present = new Set(Array.from(client.guilds?.cache.values() ?? [], guild => guild.id));
    if (present.size === 0) return;
    const checkedAt = now();
    const [known, departures] = await Promise.all([store.knownGuildIds(), store.departures()]);

    const returned = [...departures.keys()].filter(id => present.has(id));
    await store.forgetDepartures(returned);
    const newlyDeparted = [...known].filter(id => !present.has(id) && !departures.has(id));
    await store.markDeparted(newlyDeparted, checkedAt);
    if (returned.length || newlyDeparted.length) {
      logger("INFO", LOG_CONTEXT, `Servere parasite de bot: ${newlyDeparted.length} noi, ${returned.length} revenite; datele raman 30 de zile dupa plecare`);
    }

    for (const [guildId, leftAt] of departures) {
      if (signal?.aborted || !client.isReady()) return;
      if (present.has(guildId) || checkedAt.getTime() - leftAt.getTime() < DEPARTED_GUILD_RETENTION_MS) continue;
      const membership = await membershipOf(guildId);
      if (membership === "member") await store.forgetDepartures([guildId]);
      if (membership !== "gone") continue;
      await store.eraseGuild(guildId);
      logger("INFO", LOG_CONTEXT, `Datele serverului ${guildId} au fost sterse, la 30 de zile dupa ce botul a fost scos`);
    }
  };
}
