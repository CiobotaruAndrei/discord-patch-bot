import { dateNow } from "../../shared/clock.js";
import { inLanguage, shownText, type TextPerLanguage } from "../../shared/language/botLanguage.js";
import { operatorLanguage } from "../../shared/language/operatorText.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { OperatorActivityStore } from "../operator-report/operatorActivity.js";
import type { OperatorReportPayload } from "../operator-report/weeklyOperatorReport.js";
import { alertKindFamily, buildAdminAlertEmbed, getAlertGuidance } from "./adminAlertContent.js";
import {
  adminChannelsDestination, operatorWebhookDestination, type AdminAlertDiscordClient, type OperatorWebhook
} from "./adminAlertDestinations.js";

export interface AdminAlertCooldowns {
  claim: (id: string, now: Date) => Promise<boolean>;
  release: (id: string) => Promise<void>;
}

interface AdminAlertsDeps extends Pick<Parameters<typeof adminChannelsDestination>[0], "GuildModel"> {
  cooldowns: AdminAlertCooldowns;
  webhook: OperatorWebhook;
  operatorActivity: Pick<OperatorActivityStore, "record">;
  logger: LoggerFunction;
}

export type AdminAlerts = {
  adminAlert: (kind: string, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string) => Promise<boolean>;
  sendOperatorReport: (buildPayload: () => OperatorReportPayload) => Promise<void>;
  setAdminAlertDiscordClient: (client: AdminAlertDiscordClient | null) => void;
};

const SOURCE_ALERT_FAMILIES: ReadonlySet<string> = new Set(["drift", "cb"]);
const CONTROLLED_STOPS: ReadonlySet<string> = new Set(["process:SIGTERM", "process:SIGINT"]);

export function createAdminAlerts({ cooldowns, webhook, GuildModel, operatorActivity, logger }: AdminAlertsDeps): AdminAlerts {
  let discordClient: AdminAlertDiscordClient | null = null;
  const destinations = [
    operatorWebhookDestination(webhook, logger),
    adminChannelsDestination({ GuildModel, getClient: () => discordClient, logger })
  ];

  async function countForOperatorReport(kind: string, title: TextPerLanguage, subject: string | undefined): Promise<void> {
    if (CONTROLLED_STOPS.has(kind) || getAlertGuidance(kind).severity === "info") return;
    await operatorActivity.record({
      kind: SOURCE_ALERT_FAMILIES.has(alertKindFamily(kind)) ? "source" : "problem",
      name: [kind, subject].filter(Boolean).join(":"),
      title: inLanguage(operatorLanguage(), () => shownText(title))
    });
  }

  async function adminAlert(kind: string, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string): Promise<boolean> {
    if (!destinations.some(destination => destination.isReady())) return false;
    const now = dateNow();
    const cooldownId = [kind, guildId, subject].filter(Boolean).join(":");
    if (!(await cooldowns.claim(cooldownId, now))) return true;
    if (!guildId) await countForOperatorReport(kind, title, subject);

    let attempted = 0;
    let succeeded = 0;
    for (const destination of destinations) {
      const delivery = await destination.deliver(() => buildAdminAlertEmbed(kind, title, body, now), guildId);
      attempted += delivery.attempted;
      succeeded += delivery.succeeded;
    }
    if (succeeded > 0) {
      logger("INFO", "ADMIN_ALERT", `Alerta trimisa: ${kind} - ${inLanguage(operatorLanguage(), () => shownText(title))} (${succeeded}/${attempted} destinatii)`);
      return true;
    }
    await cooldowns.release(cooldownId);
    return false;
  }

  return {
    adminAlert,
    sendOperatorReport: buildPayload => webhook.post(inLanguage(operatorLanguage(), buildPayload)),
    setAdminAlertDiscordClient(client) { discordClient = client; }
  };
}
