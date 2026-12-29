const QUIET_BEFORE_REFRESH_MS = 5 * 60_000;
const REFRESH_EVERY_MS = 6 * 60 * 60_000;

interface ServerBaselineTimes {
  changedAt: number | null;
  refreshedAt: number;
}

export function createBaselineRefreshSchedule(now: () => number) {
  const servers = new Map<string, ServerBaselineTimes>();

  function timesOf(guildId: string): ServerBaselineTimes {
    const known = servers.get(guildId);
    if (known) return known;
    const first = { changedAt: now(), refreshedAt: now() };
    servers.set(guildId, first);
    return first;
  }

  return {
    changed(guildId: string): void {
      timesOf(guildId).changedAt = now();
    },

    due(guildId: string): boolean {
      const { changedAt, refreshedAt } = timesOf(guildId);
      return (changedAt !== null && now() - changedAt >= QUIET_BEFORE_REFRESH_MS) || now() - refreshedAt >= REFRESH_EVERY_MS;
    },

    refreshed(guildId: string, startedAt: number): void {
      const times = timesOf(guildId);
      times.refreshedAt = startedAt;
      if (times.changedAt !== null && times.changedAt <= startedAt) times.changedAt = null;
    },

    forgetServersOutside(guildIds: readonly string[]): void {
      const known = new Set(guildIds);
      for (const guildId of servers.keys()) if (!known.has(guildId)) servers.delete(guildId);
    }
  };
}
