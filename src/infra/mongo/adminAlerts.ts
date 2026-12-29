import { asyncMethodOf } from "../../shared/objectMethods.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import { errorMessage, errorCode, isDuplicateKeyError } from "../../shared/errors.js";
import { forgetAdminAlertChannel } from "../../features/guild-config/guildConfigRepository.js";
import { operatorLanguage } from "../../shared/language/operatorText.js";
import { inLanguage, shownText, type TextPerLanguage } from "../../shared/language/botLanguage.js";
import { alertKindFamily, buildAdminAlertEmbed, getAlertGuidance, toAdminAlertChannelPayload, toAdminAlertWebhookPayload } from "./adminAlertContent.js";
import type { AdminAlertEmbedPayload } from "./adminAlertContent.js";
import type { OperatorActivityStore } from "../../features/operator-report/operatorActivity.js";
import type { OperatorReportPayload } from "../../features/operator-report/weeklyOperatorReport.js";

interface AdminAlertCooldownDoc {
  _id: string;
  lastSentAt: Date;
}

interface AdminAlertGuildDoc {
  _id: string;
  adminAlertChannelId?: string | null;
  language?: string | null;
}

interface AdminAlertDiscordClient {
  user?: { id?: string } | null;
  channels: {
    fetch(channelId: string): Promise<unknown> | unknown;
  };
}

interface AdminAlertsContext {
  env: RuntimeEnv;
  AdminAlertCooldownModel: {
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
    findOneAndUpdate(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<AdminAlertCooldownDoc | null>;
    create(doc: AdminAlertCooldownDoc): Promise<unknown>;
  };
  GuildModel: {
    find(filter: Record<string, unknown>, projection?: Record<string, number>): {
      lean(): Promise<AdminAlertGuildDoc[]>;
    };
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<WriteCounts>;
  };
  axios: { post(url: string, data: unknown, config?: { timeout?: number }): Promise<unknown> };
  logger: LoggerFunction;
  operatorActivity: Pick<OperatorActivityStore, "record">;
  adminAlert?: typeof adminAlert;
  setAdminAlertDiscordClient?: typeof setAdminAlertDiscordClient;
}

let runtimeContext: Pick<AdminAlertsContext, "env" | "AdminAlertCooldownModel" | "GuildModel" | "axios" | "logger" | "operatorActivity">;
let discordClient: AdminAlertDiscordClient | null = null;
const recentSends = new Map<string, number>();

function forgetExpiredSends(now: number, cooldownMs: number): void {
  for (const [id, sentAt] of recentSends) {
    if (now - sentAt >= cooldownMs) recentSends.delete(id);
  }
}

function claimInMemory(cooldownId: string, now: number, cooldownMs: number): boolean {
  forgetExpiredSends(now, cooldownMs);
  if (recentSends.has(cooldownId)) return false;
  recentSends.set(cooldownId, now);
  return true;
}

function setAdminAlertDiscordClient(client: AdminAlertDiscordClient | null): void {
  discordClient = client;
}

function isPermanentDiscordChannelError(err: unknown): boolean {
  return new Set([10003, 10004, 50001, 50013]).has(Number(errorCode(err)));
}

async function sendDiscordAdminAlerts(
  buildPayload: () => AdminAlertEmbedPayload,
  guildId: string | undefined
): Promise<{ attempted: number; succeeded: number }> {
  const { GuildModel, logger } = runtimeContext;
  const client = discordClient;
  if (!client?.user?.id) return { attempted: 0, succeeded: 0 };
  const filter: Record<string, unknown> = { adminAlertChannelId: { $ne: null } };
  if (guildId) filter._id = guildId;
  const guilds = await GuildModel.find(filter, { _id: 1, adminAlertChannelId: 1, language: 1 }).lean().catch((err: unknown) => {
    logger("WARN", "ADMIN_ALERT", "Nu am putut citi canalele administrative", errorMessage(err));
    return [];
  });
  let attempted = 0;
  let succeeded = 0;
  for (const guild of guilds) {
    const channelId = guild.adminAlertChannelId;
    if (!channelId) continue;
    attempted++;
    try {
      const send = asyncMethodOf(await client.channels.fetch(channelId), "send");
      if (!send) throw Object.assign(new Error("Canal administrativ invalid"), { code: 10003 });
      await send(toAdminAlertChannelPayload(inLanguage(guild.language, buildPayload)));
      succeeded++;
    } catch (err: unknown) {
      logger("WARN", "ADMIN_ALERT", `Nu am putut trimite alerta in canalul administrativ ${channelId}`, errorMessage(err));
      if (isPermanentDiscordChannelError(err)) {
        await forgetAdminAlertChannel(GuildModel, guild._id, channelId).catch(() => undefined);
      }
    }
  }
  return { attempted, succeeded };
}

async function resetCooldown(cooldownId: string): Promise<void> {
  const { AdminAlertCooldownModel, logger } = runtimeContext;
  recentSends.delete(cooldownId);
  try {
    await AdminAlertCooldownModel.updateOne(
      { _id: cooldownId },
      { $set: { lastSentAt: new Date(0) } }
    );
  } catch (resetErr) {
    logger("WARN", "ADMIN_ALERT", "Nu am putut reseta cooldown-ul dupa esecul livrarii", errorMessage(resetErr));
  }
}

const SOURCE_ALERT_FAMILIES: ReadonlySet<string> = new Set(["drift", "cb"]);
const CONTROLLED_STOPS: ReadonlySet<string> = new Set(["process:SIGTERM", "process:SIGINT"]);

async function countForOperatorReport(kind: string, title: TextPerLanguage, subject: string | undefined): Promise<void> {
  if (CONTROLLED_STOPS.has(kind) || getAlertGuidance(kind).severity === "info") return;
  await runtimeContext.operatorActivity.record({
    kind: SOURCE_ALERT_FAMILIES.has(alertKindFamily(kind)) ? "source" : "problem",
    name: [kind, subject].filter(Boolean).join(":"),
    title: inLanguage(operatorLanguage(), () => shownText(title))
  });
}

async function sendOperatorReport(buildPayload: () => OperatorReportPayload): Promise<void> {
  const { env, axios } = runtimeContext;
  await axios.post(env.ADMIN_WEBHOOK_URL, inLanguage(operatorLanguage(), buildPayload), { timeout: 5000 });
}

async function adminAlert(kind: string, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string): Promise<boolean> {
  const { env, AdminAlertCooldownModel, axios, logger } = runtimeContext;
  const url = env.ADMIN_WEBHOOK_URL;
  if (!url && !discordClient?.user?.id) return false;
  const now = new Date();
  const cooldownThreshold = new Date(now.getTime() - env.ADMIN_ALERT_COOLDOWN_MS);
  const cooldownId = [kind, guildId, subject].filter(Boolean).join(":");

  let allowed = false;
  try {
    const result = await AdminAlertCooldownModel.findOneAndUpdate(
      { _id: cooldownId, lastSentAt: { $lte: cooldownThreshold } },
      { $set: { lastSentAt: now } },
      { returnDocument: "before" }
    );
    if (result) {
      allowed = true;
    } else {
      try {
        await AdminAlertCooldownModel.create({ _id: cooldownId, lastSentAt: now });
        allowed = true;
      } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
      }
    }
  } catch (err) {
    logger("WARN", "ADMIN_ALERT", "Pauza alertelor nu a putut fi citita din baza de date; folosesc pauza din memorie", errorMessage(err));
    allowed = claimInMemory(cooldownId, now.getTime(), env.ADMIN_ALERT_COOLDOWN_MS);
  }

  if (!allowed) return true;
  forgetExpiredSends(now.getTime(), env.ADMIN_ALERT_COOLDOWN_MS);
  recentSends.set(cooldownId, now.getTime());
  if (!guildId) await countForOperatorReport(kind, title, subject);

  const buildPayload = () => buildAdminAlertEmbed(kind, title, body, now);
  let attempted = 0;
  let succeeded = 0;
  if (url) {
    attempted++;
    try {
      await axios.post(url, toAdminAlertWebhookPayload(inLanguage(operatorLanguage(), buildPayload)), { timeout: 5000 });
      succeeded++;
    } catch (err) {
      logger("WARN", "ADMIN_ALERT", "Nu am putut trimite webhook admin", errorMessage(err));
    }
  }
  const discordResult = await sendDiscordAdminAlerts(buildPayload, guildId);
  attempted += discordResult.attempted;
  succeeded += discordResult.succeeded;
  if (succeeded > 0) {
    logger("INFO", "ADMIN_ALERT", `Alerta trimisa: ${kind} - ${inLanguage(operatorLanguage(), () => shownText(title))} (${succeeded}/${attempted} destinatii)`);
    return true;
  }
  await resetCooldown(cooldownId);
  return false;
}

function buildAdminAlertsFrom(context: AdminAlertsContext) {
  recentSends.clear();
  runtimeContext = {
    env: context.env,
    AdminAlertCooldownModel: context.AdminAlertCooldownModel,
    GuildModel: context.GuildModel,
    axios: context.axios,
    logger: context.logger,
    operatorActivity: context.operatorActivity
  };

  return { adminAlert, sendOperatorReport, setAdminAlertDiscordClient };
}

function attachAdminAlerts(target: AdminAlertsContext): void {
  Object.assign(target, buildAdminAlertsFrom(target));
}

attachAdminAlerts.buildFrom = buildAdminAlertsFrom;

export default attachAdminAlerts;
