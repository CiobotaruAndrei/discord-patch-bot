"use strict";

import { recordServerAuditEntry, type GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import { sequentialRunner, type TransactionRunner } from "../../shared/transactionPort.js";
import type { ServerAuditLogEntry } from "../admin-records/adminRecordsTypes.js";
import type { AdminCommandAccessConfig } from "../guild-config/adminAccessSettingsTypes.js";
import { guildPath, guildPaths, type GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import type { AdminScopeId } from "./adminScopeIds.js";
import type { GuildAdminAccessDoc, GuildAdminAccessQuery } from "./adminGuardContracts.js";

interface AdminAccessReadModelLike {
  findOne?: (filter: { _id: string }) => GuildAdminAccessQuery | Promise<GuildAdminAccessDoc | null>;
}

export async function loadAdminAccessDoc(GuildModel: AdminAccessReadModelLike, guildId: string): Promise<GuildAdminAccessDoc | null> {
  if (!GuildModel.findOne) return null;
  const result = GuildModel.findOne({ _id: guildId });
  const doc = "lean" in result ? await result.lean() : await result;
  return doc || null;
}

function accessRules(keys: readonly string[]) {
  return guildPaths("adminCommandAccessByCommand", Object.fromEntries(keys.map(key => [key, ""])));
}

export async function saveAdminAccessRule(
  GuildModel: GuildWriteModel<unknown>,
  GuildAuditLogModel: GuildAuditLogModelLike,
  guildId: string,
  input: {
    scope: AdminScopeId;
    access: AdminCommandAccessConfig & { updatedBy: string; updatedAt: Date };
    legacyKeys: readonly string[];
    audit: Omit<ServerAuditLogEntry, "serverId" | "at">;
    operationId?: string;
  },
  runner?: TransactionRunner
): Promise<void> {
  const { scope, access, legacyKeys, audit, operationId } = input;
  const ruleUpdate = scope === "global"
    ? { $set: { adminCommandAccess: access } }
    : {
        $set: guildPath("adminCommandAccessByCommand", scope, access),
        ...(legacyKeys.length ? { $unset: accessRules(legacyKeys) } : {})
      };
  const run = runner ?? sequentialRunner;
  await run.atomic("admin-access-save", async session => {
    const options = session ? { session } : undefined;
    await GuildModel.updateOne({ _id: guildId }, ruleUpdate, { upsert: true, ...(options ?? {}) });
    await recordServerAuditEntry(GuildAuditLogModel, guildId, audit, operationId, options);
  });
}

export async function deleteAdminAccessRule(
  GuildModel: GuildWriteModel<unknown>,
  GuildAuditLogModel: GuildAuditLogModelLike,
  guildId: string,
  input: {
    scope: string;
    lookupKeys: readonly string[];
    audit: Omit<ServerAuditLogEntry, "serverId" | "at">;
    operationId?: string;
  },
  runner?: TransactionRunner
): Promise<void> {
  const { scope, lookupKeys, audit, operationId } = input;
  const ruleUpdate = scope === "global"
    ? { $set: { adminCommandAccess: null } }
    : { $unset: accessRules(lookupKeys) };
  const run = runner ?? sequentialRunner;
  await run.atomic("admin-access-delete", async session => {
    const options = session ? { session } : undefined;
    await GuildModel.updateOne({ _id: guildId }, ruleUpdate, { upsert: true, ...(options ?? {}) });
    await recordServerAuditEntry(GuildAuditLogModel, guildId, audit, operationId, options);
  });
}
