import {
  buildConfigSnapshot,
  loadConfigBackupWithAudit,
  normalizeBackupName,
  saveConfigBackupRecord,
  type GuildConfigBackupRecord
} from "../features/admin-records/configBackupRepository.js";
import type { ConfigBackupRecord } from "../features/admin-records/adminRecordsTypes.js";
import type { GuildSettings } from "../features/guild-config/guildSettingsTypes.js";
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


export async function saveConfigBackup(
  model: Parameters<typeof saveConfigBackupRecord>[0],
  guildId: string,
  name: string,
  createdBy: string,
  settings: GuildSettings | null
): Promise<ConfigBackupRecord | null> {
  const record = { name: normalizeBackupName(name), createdBy, createdAt: new Date(), snapshot: buildConfigSnapshot(settings) };
  return await saveConfigBackupRecord(model, guildId, record) ? record : null;
}

export async function loadConfigBackup(
  model: Parameters<typeof loadConfigBackupWithAudit>[0],
  guildId: string,
  backup: ConfigBackupRecord
): Promise<void> {
  const chain = { sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] };
  const auditModel = { create: async (entry: unknown) => entry, find: () => chain, deleteMany: async () => ({ deletedCount: 0 }) };
  await loadConfigBackupWithAudit(model, auditModel, guildId, backup, { action: "backup-load", userId: "admin" });
}
