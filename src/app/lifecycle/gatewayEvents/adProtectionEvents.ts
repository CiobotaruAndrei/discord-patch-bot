import type { AdProtectionRuntime } from "../../../features/ad-protection/adProtectionRuntime.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function adProtectionEvents(runtime: AdProtectionRuntime): GatewayEventModule {
  return {
    name: "ad-protection",
    register({ messages, logger, errorDetail, track }) {
      messages.subscribe(message => {
        if (message.bot) return;
        const firstAttachment = message.attachments[0];
        track("adProtection", runtime.handleMessage({
          guildId: message.guildId,
          authorId: message.authorId,
          authorTag: message.authorTag,
          channelId: message.channelId,
          content: message.text,
          attachmentUrl: firstAttachment?.url || null,
          attachmentName: firstAttachment?.name ?? null,
          attachmentSize: firstAttachment?.size ?? null,
          attachmentCount: message.attachments.length,
          deleteMessage: () => message.deleteMessage()
        })).catch(err => logger("ERROR", "AD_PROTECTION", "Verificarea reclamelor a esuat", errorDetail(err)));
      });
    }
  };
}
