import type { LoggerFunction } from "../../shared/logging.js";
import { errorDetail } from "../../shared/errors.js";
import { inGuildLanguage } from "../../shared/language/guildLanguage.js";
import { tr, type TextPerLanguage } from "../../shared/language/botLanguage.js";
import { loadGuildLanguage } from "../guild-config/guildLanguageLoading.js";
import { createModerationCaseRepository, type ModerationCase, type ModerationCaseModelLike } from "./moderationCaseRepository.js";
import { liftRecordedBan, type GuildBans } from "./recordedBan.js";

const BATCH_LIMIT = 100;
const RETRY_DELAY_MS = 60 * 60_000;

interface ExpiredBanClient {
  guilds?: { cache: { values(): IterableIterator<{ id: string; bans?: GuildBans }> } };
}

interface ExpiredBanRuntimeDeps {
  ModerationCaseModel: ModerationCaseModelLike;
  getGuildSettings(guildId: string): Promise<unknown>;
  logger: LoggerFunction;
  adminAlert(kind: string, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string): Promise<unknown>;
  now?(): Date;
}

export function createExpiredBanRuntime(deps: ExpiredBanRuntimeDeps) {
  const cases = createModerationCaseRepository(deps.ModerationCaseModel);
  const now = deps.now ?? (() => new Date());

  async function lift(bans: GuildBans, record: ModerationCase): Promise<void> {
    if (await liftRecordedBan(cases, bans, record, tr`Ban temporar expirat`)) {
      deps.logger("INFO", "TEMPORARY_BAN", "Ban temporar expirat, ridicat automat", { guildId: record.guildId, userId: record.userId });
    }
    await cases.cancelPlannedUnban(record._id);
  }

  async function reportFailure(record: ModerationCase, error: unknown): Promise<void> {
    deps.logger("WARN", "TEMPORARY_BAN", "Un ban temporar expirat nu a putut fi ridicat; se reincearca peste o ora", { guildId: record.guildId, userId: record.userId, error: errorDetail(error) });
    await cases.postponeUnban(record._id, new Date(now().getTime() + RETRY_DELAY_MS)).catch(() => undefined);
    await deps.adminAlert(
      "moderation:temporary-ban",
      () => tr`Un ban temporar expirat nu a putut fi ridicat`,
      () => tr`Utilizatorul <@${record.userId}> trebuia debanat. Verifica permisiunea Ban Members a botului sau ruleaza \`/unban\`. Botul reincearca peste o ora.`,
      record.guildId,
      record.userId
    ).catch(() => null);
  }

  async function liftExpired(client: ExpiredBanClient): Promise<void> {
    const guilds = new Map(client.guilds ? [...client.guilds.cache.values()].map(guild => [guild.id, guild] as const) : []);
    for (const record of await cases.dueBans(now(), BATCH_LIMIT)) {
      const bans = guilds.get(record.guildId)?.bans;
      if (!bans) {
        await cases.postponeUnban(record._id, new Date(now().getTime() + RETRY_DELAY_MS));
        continue;
      }
      await loadGuildLanguage(deps.getGuildSettings, record.guildId);
      await inGuildLanguage(record.guildId, () => lift(bans, record).catch((error: unknown) => reportFailure(record, error)));
    }
  }

  return { liftExpired };
}
