import { errorCode, errorMessage } from "../../shared/errors.js";
import { createFailureLog } from "../../shared/failureLog.js";
import { inLanguage } from "../../shared/language/botLanguage.js";
import { operatorLanguage } from "../../shared/language/operatorText.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import { forgetAdminAlertChannel } from "../guild-config/guildConfigRepository.js";
import { toAdminAlertChannelPayload, toAdminAlertWebhookPayload, type AdminAlertEmbedPayload } from "./adminAlertContent.js";

interface AdminAlertDelivery {
  attempted: number;
  succeeded: number;
}

export interface AdminAlertDestination {
  isReady(): boolean;
  deliver(buildAlert: () => AdminAlertEmbedPayload, guildId: string | undefined): Promise<AdminAlertDelivery>;
}

export interface OperatorWebhook {
  readonly configured: boolean;
  post(payload: unknown): Promise<void>;
}

interface AdminAlertGuildDoc {
  _id: string;
  adminAlertChannelId?: string | null;
  language?: string | null;
}

export interface AdminAlertDiscordClient {
  user?: { id?: string } | null;
  channels: { fetch(channelId: string): Promise<unknown> | unknown };
}

interface AdminChannelsDeps {
  GuildModel: {
    find(filter: Record<string, unknown>, projection?: Record<string, number>): { lean(): Promise<AdminAlertGuildDoc[]> };
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<WriteCounts>;
  };
  getClient(): AdminAlertDiscordClient | null;
  logger: LoggerFunction;
}

const PERMANENT_CHANNEL_ERRORS: ReadonlySet<number> = new Set([10003, 10004, 50001, 50013]);

export function operatorWebhookDestination(webhook: OperatorWebhook, logger: LoggerFunction): AdminAlertDestination {
  return {
    isReady: () => webhook.configured,
    async deliver(buildAlert) {
      if (!webhook.configured) return { attempted: 0, succeeded: 0 };
      try {
        await webhook.post(toAdminAlertWebhookPayload(inLanguage(operatorLanguage(), buildAlert)));
        return { attempted: 1, succeeded: 1 };
      } catch (err) {
        logger("WARN", "ADMIN_ALERT", "Nu am putut trimite webhook admin", errorMessage(err));
        return { attempted: 1, succeeded: 0 };
      }
    }
  };
}

export function adminChannelsDestination({ GuildModel, getClient, logger }: AdminChannelsDeps): AdminAlertDestination {
  const failures = createFailureLog(logger, "ADMIN_ALERT");

  async function guildsWithChannel(guildId: string | undefined): Promise<AdminAlertGuildDoc[]> {
    const filter = { adminAlertChannelId: { $ne: null }, ...(guildId ? { _id: guildId } : {}) };
    return GuildModel.find(filter, { _id: 1, adminAlertChannelId: 1, language: 1 }).lean().catch((err: unknown) => {
      logger("WARN", "ADMIN_ALERT", "Nu am putut citi canalele administrative", errorMessage(err));
      return [];
    });
  }

  return {
    isReady: () => Boolean(getClient()?.user?.id),
    async deliver(buildAlert, guildId) {
      const client = getClient();
      if (!client?.user?.id) return { attempted: 0, succeeded: 0 };
      let attempted = 0;
      let succeeded = 0;
      for (const guild of await guildsWithChannel(guildId)) {
        const channelId = guild.adminAlertChannelId;
        if (!channelId) continue;
        attempted++;
        try {
          const send = asyncMethodOf(await client.channels.fetch(channelId), "send");
          if (!send) throw Object.assign(new Error("Canal administrativ invalid"), { code: 10003 });
          await send(toAdminAlertChannelPayload(inLanguage(guild.language, buildAlert)));
          succeeded++;
        } catch (err: unknown) {
          logger("WARN", "ADMIN_ALERT", `Nu am putut trimite alerta in canalul administrativ ${channelId}`, errorMessage(err));
          if (PERMANENT_CHANNEL_ERRORS.has(Number(errorCode(err)))) {
            await forgetAdminAlertChannel(GuildModel, guild._id, channelId).catch(failures.instead("forgetAdminAlertChannel", undefined, String(guild._id)));
          }
        }
      }
      return { attempted, succeeded };
    }
  };
}
