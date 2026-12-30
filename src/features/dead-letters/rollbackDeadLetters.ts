import { dateNow } from "../../shared/clock.js";
import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { ReportRollbackFailure } from "../notification-delivery/rollbackReporter.js";
import type { DeadLetterModelLike } from "./deadLetterRepository.js";

export interface RollbackReportDeps {
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "insertMany">;
  logger: LoggerFunction;
  adminAlert?: (kind: string, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string) => Promise<unknown>;
}

export function createReportRollbackFailure(deps: RollbackReportDeps): ReportRollbackFailure {
  return async (context, error) => {
    const message = error instanceof Error ? error.message : String(error);
    await deps.GuildDeadLetterModel.insertMany([{
      guildId: context.guildId,
      kind: context.kind,
      itemId: context.itemId,
      title: "Rollback reconciliation required",
      reason: message,
      attempts: 1,
      failedAt: dateNow()
    }], { ordered: false }).catch(persistError => {
      deps.logger("WARN", "ROLLBACK", `Persistarea reconcilierii rollback a esuat pentru ${context.kind}/${context.itemId}`, persistError);
    });
    await deps.adminAlert?.(
      `rollback-failed:${context.kind}`,
      "Rollback deduplicare esuat",
      `${context.kind} ${context.itemId} (guild ${context.guildId}): ${message}`,
      context.guildId
    )?.catch(() => undefined);
  };
}
