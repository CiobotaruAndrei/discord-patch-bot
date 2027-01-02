import { createFailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { tr } from "../../shared/language/botLanguage.js";
import { describeSanctionOutcome, executeElevatedRoleSanction, type SanctionServer } from "./elevatedRoleSanction.js";
import type { UnfinishedSanctions } from "./unfinishedSanctions.js";

interface SanctionRetryDeps {
  sanctions: Pick<UnfinishedSanctions, "list" | "finish">;
  sanctionServer: (guildId: string) => Promise<SanctionServer | null>;
  publish: (guildId: string, message: string) => Promise<unknown>;
  logger: LoggerFunction;
}

export async function retryUnfinishedSanctions(guildId: string, deps: SanctionRetryDeps): Promise<boolean> {
  const pending = await deps.sanctions.list(guildId);
  if (pending.length === 0) return true;
  const server = await deps.sanctionServer(guildId);
  if (!server) return false;
  const failures = createFailureLog(deps.logger, "SANCTION_RETRY");
  let complete = true;
  for (const { actorId, reason } of pending) {
    const outcome = await executeElevatedRoleSanction({
      resolveActor: () => server.resolveActor(actorId),
      botHighestRolePosition: () => server.botHighestRolePosition,
      everyoneRoleId: server.everyoneRoleId,
      reason,
      failures
    });
    if (outcome.interrupted) {
      complete = false;
      continue;
    }
    await deps.sanctions.finish(guildId, actorId);
    if (outcome.actorKnown) await deps.publish(guildId, tr`Sanctiunea ramasa neterminata pentru <@${actorId}> a fost reluata. ${describeSanctionOutcome(outcome)}`).catch(failures.instead("publish", undefined, guildId));
  }
  return complete;
}
