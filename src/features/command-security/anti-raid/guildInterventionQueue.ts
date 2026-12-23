"use strict";

export type InterventionRunner = (guildId: string, channelIds: readonly string[]) => Promise<void>;

interface QueuedIntervention {
  channelIds: Set<string>;
  done: Promise<void>;
}

export function createGuildInterventionQueue(run: InterventionRunner): InterventionRunner {
  const running = new Map<string, Promise<void>>();
  const queued = new Map<string, QueuedIntervention>();

  function start(guildId: string, channelIds: readonly string[]): Promise<void> {
    const current = run(guildId, channelIds).finally(() => {
      if (running.get(guildId) === current) running.delete(guildId);
    });
    running.set(guildId, current);
    return current;
  }

  return function schedule(guildId, channelIds) {
    const waiting = queued.get(guildId);
    if (waiting) {
      for (const channelId of channelIds) waiting.channelIds.add(channelId);
      return waiting.done;
    }
    const current = running.get(guildId);
    if (!current) return start(guildId, channelIds);

    const merged = new Set(channelIds);
    const next = (): Promise<void> => {
      queued.delete(guildId);
      return start(guildId, [...merged]);
    };
    const done = current.then(next, next);
    queued.set(guildId, { channelIds: merged, done });
    return done;
  };
}
