import type { SecurityMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type { IncomingMessage } from "../../shared/incomingMessage.js";
import { tr } from "../../shared/language/botLanguage.js";

export async function deleteThreatMessage(message: IncomingMessage, metrics: SecurityMetricRecorder | undefined): Promise<string> {
  try {
    await message.deleteMessage();
    metrics?.threatDeleted();
    return tr`mesaj sters`;
  } catch (error: unknown) {
    metrics?.threatDeleteFailed();
    const reason = error instanceof Error ? error.message : tr`eroare Discord necunoscuta`;
    return tr`mesaj nesters: ${reason}`;
  }
}
