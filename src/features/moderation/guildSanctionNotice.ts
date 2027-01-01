import { fieldAt, identifierAt } from "../../shared/discordGuildReading.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { textOf } from "../../shared/unknownValues.js";
import type { ModerationCaseRepository } from "./moderationCaseRepository.js";
import { createSanctionNotice } from "./sanctionNotice.js";

interface GuildSanctionNoticeDeps {
  cases: ModerationCaseRepository;
  readUsers(): unknown;
  logger: LoggerFunction;
}

export async function readBanReason(guild: unknown, userId: string): Promise<string | null> {
  const fetchBan = asyncMethodOf(fieldAt(guild, "bans"), "fetch");
  return fetchBan ? textOf(fieldAt(await fetchBan({ user: userId, force: true }), "reason")) : null;
}

export function createGuildSanctionNotice(deps: GuildSanctionNoticeDeps) {
  return (guild: unknown, guildId: string, userId: string): ReturnType<typeof createSanctionNotice> => createSanctionNotice({
    cases: deps.cases,
    guild: { id: guildId, name: identifierAt(guild, "name") ?? undefined },
    userId,
    sendPrivately: async payload => {
      const send = asyncMethodOf(deps.readUsers(), "send");
      if (!send) throw new Error("Utilizatorul nu poate primi mesaje private.");
      return send(userId, payload);
    },
    currentBanReason: () => readBanReason(guild, userId),
    logger: deps.logger
  });
}
