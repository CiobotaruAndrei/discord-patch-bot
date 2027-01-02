import { timeNow } from "../../shared/clock.js";
import type { FailureLog } from "../../shared/failureLog.js";
import { tr } from "../../shared/language/botLanguage.js";

const REFILL_RETRY_MS = 60 * 60_000;

interface UnfinishedRefill {
  categoryId: string;
  channelIds: readonly string[];
}

export interface ReturnedChannels {
  returned: string[];
  leftOut: string[];
}

interface RefillRetryDeps {
  returnToCategory: (guildId: string, categoryId: string, channelIds: readonly string[]) => Promise<ReturnedChannels | null>;
  publish: (guildId: string, message: string) => Promise<unknown>;
  failures: FailureLog;
}

export function createUnfinishedRefills(now: () => number = timeNow) {
  const byGuild = new Map<string, Array<UnfinishedRefill & { until: number }>>();

  function keep(guildId: string, refills: Array<UnfinishedRefill & { until: number }>): void {
    if (refills.length > 0) byGuild.set(guildId, refills);
    else byGuild.delete(guildId);
  }

  return {
    remember(guildId: string, refill: UnfinishedRefill): void {
      keep(guildId, [...byGuild.get(guildId) ?? [], { ...refill, until: now() + REFILL_RETRY_MS }]);
    },
    async retry(guildId: string, { returnToCategory, publish, failures }: RefillRetryDeps): Promise<boolean> {
      const pending = byGuild.get(guildId) ?? [];
      byGuild.delete(guildId);
      const remaining: Array<UnfinishedRefill & { until: number }> = [];
      for (const refill of pending.filter(({ until }) => until > now())) {
        const result = await returnToCategory(guildId, refill.categoryId, refill.channelIds).catch(failures.instead("returnToCategory", null, guildId));
        const leftOut = result ? result.leftOut : refill.channelIds;
        if (leftOut.length > 0) remaining.push({ ...refill, channelIds: leftOut });
        if (result && result.returned.length > 0) await publish(guildId, tr`Aceste canale au fost puse inapoi in categoria recreata \`${refill.categoryId}\`: ${result.returned.map(id => `<#${id}>`).join(", ")}.`)
          .catch(failures.instead("publishReturnedChannels", undefined, guildId));
      }
      keep(guildId, [...byGuild.get(guildId) ?? [], ...remaining]);
      return remaining.length === 0;
    }
  };
}

export type RememberUnfinishedRefill = ReturnType<typeof createUnfinishedRefills>["remember"];
