import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { ServerAuditLogEntry } from "../admin-records/adminRecordsTypes.js";
import { recordServerAuditEntry, type GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import { buildResetConfiguration } from "../guild-config/guildConfigDefaults.js";
import type { GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import { clearYoutubeErrors, type YoutubeErrorModelLike } from "../youtube/youtubeErrorsRepository.js";
import { clearDeadLetters, type DeadLetterModelLike } from "../dead-letters/deadLetterRepository.js";
import { sequentialRunner, type TransactionRunner } from "../../shared/transactionPort.js";

export interface ApprovalCancellationModel {
  updateMany: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"guildPermissionRequests" | "guildAdRequests", Filter>, update: CollectionUpdate<"guildPermissionRequests" | "guildAdRequests", Update>, options?: Record<string, unknown>) => Promise<unknown>;
}

interface GuildRecordsCleanup {
  deleteMany: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildPlayerCountWatch", Filter>, options?: Record<string, unknown>) => Promise<unknown>;
}

export async function resetGuildConfigurationWithAudit(
  GuildModel: GuildWriteModel,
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
