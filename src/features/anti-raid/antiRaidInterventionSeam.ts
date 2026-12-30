"use strict";

export interface RaidInterventionSeam {
  run: (guildId: string) => Promise<boolean>;
  bind: (runner: (guildId: string) => Promise<unknown>) => void;
  captureBaseline: (guildId: string) => Promise<boolean>;
  bindBaseline: (capture: (guildId: string) => Promise<unknown>) => void;
  captureWebhookBaseline: (guildId: string) => Promise<boolean>;
  bindWebhookBaseline: (capture: (guildId: string) => Promise<boolean>) => void;
}

export function createRaidInterventionSeam(failures: FailureLog): RaidInterventionSeam {
  let runner: ((guildId: string) => Promise<unknown>) | null = null;
  let baseline: ((guildId: string) => Promise<unknown>) | null = null;
  let webhookBaseline: ((guildId: string) => Promise<boolean>) | null = null;
  return {
    run: async guildId => {
      if (!runner) return false;
      await runner(guildId).catch(failures.instead("runner", undefined, guildId));
      return true;
    },
    bind: next => { runner = next; },
    captureBaseline: async guildId => {
      if (!baseline) return false;
      await baseline(guildId).catch(failures.instead("baseline", undefined, guildId));
      return true;
    },
    bindBaseline: next => { baseline = next; },
    captureWebhookBaseline: async guildId => webhookBaseline ? webhookBaseline(guildId).catch(failures.instead("webhookBaseline", false, guildId)) : false,
    bindWebhookBaseline: next => { webhookBaseline = next; }
  };
}import { type FailureLog } from "../../shared/failureLog.js";

