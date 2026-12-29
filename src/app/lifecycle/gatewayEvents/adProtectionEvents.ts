import type { AdProtectionRuntime } from "../../../features/command-security/guards/adProtectionRuntime.js";
import { asyncMethodOf } from "../../../shared/objectMethods.js";
import { numberOrNull, recordOf, textOrNull } from "../../../shared/unknownValues.js";
import { visibleMessage } from "../../../shared/visibleMessage.js";
import type { LifecycleDiscordMessage } from "../lifecycleContracts.js";
import { memberEditedContent, type GatewayEventModule } from "./gatewayEventModule.js";

export function adProtectionEvents(runtime: AdProtectionRuntime): GatewayEventModule {
  return {
    name: "ad-protection",
    register({ client, logger, errorDetail, track }) {
      const inspect = (message: LifecycleDiscordMessage): void => {
        const guildId = message.guild?.id;
        const authorId = message.author?.id;
        if (!guildId || !authorId || message.author?.bot === true) return;
        const { text, attachments } = visibleMessage(message);
        const firstAttachment = recordOf(attachments[0]);
        track("adProtection", runtime.handleMessage({
          guildId,
          authorId,
          authorTag: message.author?.tag ?? authorId,
          bot: false,
          channelId: message.channel?.id ?? null,
          content: text,
          attachmentUrl: textOrNull(firstAttachment.url),
          attachmentName: textOrNull(firstAttachment.name),
          attachmentSize: numberOrNull(firstAttachment.size),
          attachmentCount: attachments.length,
          deleteMessage: async () => asyncMethodOf(message, "delete")?.()
        })).catch(err => logger("ERROR", "AD_PROTECTION", "Verificarea reclamelor a esuat", errorDetail(err)));
      };
      client.on("messageCreate", inspect);
      client.on("messageUpdate", (previous, next) => {
        if (next && memberEditedContent(previous, next)) inspect(next);
      });
    }
  };
}
