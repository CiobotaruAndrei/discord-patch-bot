import type { SecurityMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type { MessageEvent } from "../security-alerts/securityAlertChannel.js";
import type { DirectAttachment } from "../moderation/moderationInputPolicy.js";
import { tr } from "../../shared/language/botLanguage.js";
import { numberOrNull, textOf, textOrNull } from "../../shared/unknownValues.js";
import { visibleMessage } from "../../shared/visibleMessage.js";

export function inspectedContent(message: MessageEvent): { text: string; attachments: DirectAttachment[] } {
  const { text, attachments } = visibleMessage(message);
  return {
    text,
    attachments: attachments.map(attachment => ({
      id: textOf(attachment.id),
      name: textOrNull(attachment.name),
      url: textOf(attachment.url),
      contentType: textOrNull(attachment.contentType),
      size: numberOrNull(attachment.size) ?? undefined
    }))
  };
}

export async function deleteThreatMessage(message: MessageEvent, metrics: SecurityMetricRecorder | undefined): Promise<string> {
  if (typeof message.delete !== "function") {
    metrics?.threatDeleteFailed();
    return tr`mesaj nesters: lipseste permisiunea sau operatia de stergere`;
  }
  try {
    await message.delete();
    metrics?.threatDeleted();
    return tr`mesaj sters`;
  } catch (error: unknown) {
    metrics?.threatDeleteFailed();
    const reason = error instanceof Error ? error.message : tr`eroare Discord necunoscuta`;
    return tr`mesaj nesters: ${reason}`;
  }
}
