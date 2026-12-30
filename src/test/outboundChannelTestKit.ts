import type { OutboundChannel } from "../features/notification-delivery/outboundChannel.js";

export async function noneQueued(): Promise<ReadonlySet<string>> {
  return new Set();
}

export function queueingChannel(id: string, send: OutboundChannel["send"], queued = new Set<string>()): OutboundChannel {
  return {
    id,
    alreadyQueued: async announces => new Set(announces.filter(announcement => queued.has(announcement))),
    async send(payload, meta) {
      const answer = await send(payload, meta);
      for (const announcement of meta?.announces ?? []) queued.add(announcement);
      return answer;
    }
  };
}
