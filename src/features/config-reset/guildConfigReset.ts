import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { ServerAuditLogEntry } from "../admin-records/adminRecordsTypes.js";
import { recordServerAuditEntry, type GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import { buildResetConfiguration } from "../guild-config/guildConfigDefaults.js";
import type { GuildConfigWriteModelLike } from "../guild-config/guildConfigRepository.js";
import { clearYoutubeErrors, type YoutubeErrorModelLike } from "../youtube/youtubeErrorsRepository.js";
import { clearDeadLetters, type DeadLetterModelLike } from "../notifications/deadLetterRepository.js";
import { sequentialRunner, type TransactionRunner } from "../../shared/transactionPort.js";

export interface ApprovalCancellationModel {
  updateMany(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

interface GuildRecordsCleanup {
  deleteMany(filter: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export async function resetGuildConfigurationWithAudit(
  GuildModel: GuildConfigWriteModelLike,
  GuildAuditLogModel: Pick<GuildAuditLogModelLike, "create" | "updateOne">,
  GuildYoutubeErrorModel: Pick<YoutubeErrorModelLike, "deleteMany">,
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "deleteMany">,
  guildId: string,
  defaultCurrency: CurrencyCode,
  audit: Omit<ServerAuditLogEntry, "serverId" | "at">,
  operationId: string,
  runner?: TransactionRunner,
  PlayerCountWatchModel?: GuildRecordsCleanup,
  approvalModels: readonly ApprovalCancellationModel[] = []
): Promise<void> {
  const run = runner ?? sequentialRunner;
  await run.atomic("reset-config", async session => {
    const options = session ? { session } : undefined;
    await GuildModel.updateOne(
      { _id: guildId },
      { $set: buildResetConfiguration(defaultCurrency) },
      { upsert: true, ...(options ?? {}) }
    );
    await recordServerAuditEntry(GuildAuditLogModel, guildId, audit, operationId, options);
    await clearYoutubeErrors(GuildYoutubeErrorModel, guildId, options);
    await clearDeadLetters(GuildDeadLetterModel, guildId, options);
    if (PlayerCountWatchModel) await PlayerCountWatchModel.deleteMany({ guildId }, options);
    for (const approvals of approvalModels) {
      await approvals.updateMany(
        { guildId, status: { $in: ["pending", "approved"] } },
        { $set: { status: "cancelled" } },
        options
      );
    }
  });
}
