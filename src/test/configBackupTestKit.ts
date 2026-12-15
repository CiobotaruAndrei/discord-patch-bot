import type { GuildConfigBackupRecord } from "../features/admin-records/configBackupRepository.js";
import { isRecord, recordOf } from "../shared/unknownValues.js";

export function backupFieldsOf(value: unknown): Partial<GuildConfigBackupRecord> {
  const fields = recordOf(value);
  const createdAt = fields.createdAt;
  return {
    ...(typeof fields.createdBy === "string" ? { createdBy: fields.createdBy } : {}),
    ...(createdAt instanceof Date || typeof createdAt === "string" ? { createdAt } : {}),
    ...(isRecord(fields.snapshot) ? { snapshot: fields.snapshot } : {})
  };
}
