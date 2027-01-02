import { mock } from "node:test";
import { InteractionCollector } from "discord.js";

import { processStopped } from "./simulatedProcess.js";

export interface CollectorWork {
  settled: () => Promise<void>;
  forget: () => void;
}

export function trackCollectorWork(): CollectorWork {
  const running = new Set<Promise<unknown>>();
  const listen = InteractionCollector.prototype.on;

  function tracked(listener: (...args: unknown[]) => unknown): (...args: unknown[]) => unknown {
    return (...args) => {
      const result = listener(...args);
      if (processStopped()) return result;
      const work = Promise.resolve(result).finally(() => running.delete(work));
      running.add(work);
      return result;
    };
  }

  mock.method(InteractionCollector.prototype, "on", function (this: unknown, event: string, listener: (...args: unknown[]) => unknown): unknown {
    return Reflect.apply(listen, this, [event, tracked(listener)]);
  });
  return {
    forget: () => { running.clear(); },
    async settled() {
      while (running.size > 0) await Promise.allSettled(running);
    }
  };
}
