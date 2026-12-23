"use strict";

export interface RaidInterventionSeam {
  run: (guildId: string) => Promise<boolean>;
  bind: (runner: (guildId: string) => Promise<unknown>) => void;
  isBound: () => boolean;
  captureBaseline: (guildId: string) => Promise<boolean>;
  bindBaseline: (capture: (guildId: string) => Promise<unknown>) => void;
  captureWebhookBaseline: (guildId: string) => Promise<boolean>;
  bindWebhookBaseline: (capture: (guildId: string) => Promise<boolean>) => void;
}

export function createRaidInterventionSeam(): RaidInterventionSeam {
  let runner: ((guildId: string) => Promise<unknown>) | null = null;
  let baseline: ((guildId: string) => Promise<unknown>) | null = null;
  let webhookBaseline: ((guildId: string) => Promise<boolean>) | null = null;
  return {
    run: async guildId => {
      if (!runner) return false;
      await runner(guildId).catch(() => undefined);
      return true;
    },
    bind: next => { runner = next; },
    isBound: () => runner !== null,
    captureBaseline: async guildId => {
      if (!baseline) return false;
      await baseline(guildId).catch(() => undefined);
      return true;
    },
    bindBaseline: next => { baseline = next; },
    captureWebhookBaseline: async guildId => webhookBaseline ? webhookBaseline(guildId).catch(() => false) : false,
    bindWebhookBaseline: next => { webhookBaseline = next; }
  };
}
