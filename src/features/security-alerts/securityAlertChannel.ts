import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import { sendInPages } from "../../shared/textPagination.js";

export type SecurityChannel = { id?: string; send?: (payload: DiscordReplyPayload) => Promise<unknown> };
export type SendableSecurityChannel = SecurityChannel & { send: (payload: DiscordReplyPayload) => Promise<unknown> };
export type SecurityClient = { channels?: { fetch: (channelId: string) => Promise<SecurityChannel | null> | SecurityChannel | null } };

export function ownerMention(ownerId: string | undefined): { prefix: string; allowedMentions: unknown } {
  return ownerId
    ? { prefix: `<@${ownerId}> `, allowedMentions: { parse: [], users: [ownerId] } }
    : { prefix: "", allowedMentions: { parse: [] } };
}

export async function alertChannel(deps: { client: SecurityClient }, channelId: string): Promise<SendableSecurityChannel> {
  const channel = await Promise.resolve(deps.client.channels?.fetch(channelId));
  const send = channel?.send;
  if (!channel || !send) throw new Error(`Canalul de securitate ${channelId} nu este disponibil.`);
  return { ...channel, send: payload => sendInPages(page => send.call(channel, page), payload) };
}
