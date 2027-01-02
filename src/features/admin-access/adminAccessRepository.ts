"use strict";

import { recordServerAuditEntry, type GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import { sequentialRunner, type TransactionRunner } from "../../shared/transactionPort.js";
import type { ServerAuditLogEntry } from "../admin-records/adminRecordsTypes.js";
import type { AdminCommandAccessConfig } from "../guild-config/adminAccessSettingsTypes.js";
import { ADMIN_ACCESS_MODES } from "../guild-config/adminAccessSettingsTypes.js";
import { dateOrNull, entriesOf, isRecord, memberOf, textOrNull } from "../../shared/unknownValues.js";
import { guildPath, guildPaths, type GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import type { AdminScopeId } from "./adminScopeIds.js";
import type { GuildAdminAccessDoc, GuildAdminAccessQuery } from "./adminGuardContracts.js";

interface AdminAccessReadModelLike {
  findOne?: (filter: { _id: string }) => GuildAdminAccessQuery | Promise<Record<string, unknown> | null>;
}

function decodeAccessRule(value: unknown): AdminCommandAccessConfig | null {
  if (!isRecord(value)) return null;
  return {
    mode: memberOf(ADMIN_ACCESS_MODES, value.mode),
    roleId: textOrNull(value.roleId),
    updatedBy: textOrNull(value.updatedBy),
    updatedAt: dateOrNull(value.updatedAt)
  };
}

function decodeAdminAccess(stored: Record<string, unknown>): GuildAdminAccessDoc {
  return {
    adminCommandAccess: decodeAccessRule(stored.adminCommandAccess),
    adminCommandAccessByCommand: Object.fromEntries(entriesOf(stored.adminCommandAccessByCommand).map(([scope, rule]) => [scope, decodeAccessRule(rule)]))
  };
}

export async function loadAdminAccessDoc(GuildModel: AdminAccessReadModelLike, guildId: string): Promise<GuildAdminAccessDoc | null> {
  if (!GuildModel.findOne) return null;
  const result = GuildModel.findOne({ _id: guildId });
  const doc = "lean" in result ? await result.lean() : await result;
  return doc ? decodeAdminAccess(doc) : null;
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
