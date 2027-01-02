import { tr } from "../../../shared/language/botLanguage.js";
import type { AdProtectionRuntime } from "../../../features/ad-protection/adProtectionRuntime.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";
import { createProtectionGuard } from "../protectionGuard.js";

export function adProtectionEvents(runtime: AdProtectionRuntime): GatewayEventModule {
  return {
    name: "ad-protection",
    register(context) {
      const guarded = createProtectionGuard("AD_PROTECTION", context);
      context.messages.subscribe(message => {
        if (message.bot) return;
        const firstAttachment = message.attachments[0];
        const alert = { kind: "security:ad-protection" as const, title: () => tr`Protectia impotriva reclamelor a esuat` };
        guarded({ label: "adProtection", event: "messageCreate", guildId: message.guildId, alert }, () => runtime.handleMessage({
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
        }));
      });
    }
  };
}
