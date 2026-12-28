import { asyncMethodOf } from "../../shared/objectMethods.js";
import { errorMessage } from "../../shared/errors.js";
import { sendInPages } from "../../features/command-presentation/textPagination.js";
import { tr } from "../../shared/language/botLanguage.js";

interface ProtectionAlertPublisherDeps {
  readChannelId(guildId: string): Promise<string | null | undefined>;
  fetchChannel(channelId: string): Promise<unknown>;
  reportUndelivered(guildId: string, body: string, subject: string): Promise<unknown>;
  logger?: (level: "WARN", context: string, message: string, meta?: Record<string, unknown>) => unknown;
}

const SUBJECT_MAX_CHARS = 80;

export function protectionAlertSubject(body: string): string {
  return body.replace(/<[@#][!&]?\d+>|\d+/g, "").replace(/\s+/g, " ").trim().slice(0, SUBJECT_MAX_CHARS);
}

export function createProtectionAlertPublisher(deps: ProtectionAlertPublisherDeps): (guildId: string, body: string) => Promise<unknown> {
  async function deliver(guildId: string, body: string): Promise<unknown> {
    const channelId = await deps.readChannelId(guildId);
    if (!channelId) throw new Error("canalul de alerte nu este configurat");
    const send = asyncMethodOf(await deps.fetchChannel(channelId), "send");
    if (!send) throw new Error(`canalul de alerte ${channelId} nu este accesibil`);
    return sendInPages(send, { content: body });
  }

  return async (guildId, body) => {
    try {
      return await deliver(guildId, body);
    } catch (error: unknown) {
      deps.logger?.("WARN", "PROTECTION_ALERT", "Alerta unei protectii nu a ajuns in canalul ei", { guildId, error: errorMessage(error) });
      await deps.reportUndelivered(guildId, tr`${body}\n\nCanalul protectiei nu a putut fi folosit: ${errorMessage(error)}`, protectionAlertSubject(body)).catch((reportError: unknown) => {
        deps.logger?.("WARN", "PROTECTION_ALERT", "Nici administratorii nu au putut fi anuntati despre alerta nelivrata", { guildId, error: errorMessage(reportError) });
      });
      throw error;
    }
  };
}
