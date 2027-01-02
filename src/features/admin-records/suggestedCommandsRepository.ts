"use strict";
import type { CollectionFilter, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import { dateNow } from "../../shared/clock.js";
import { toEntryDate } from "../../shared/entryDate.js";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { ServerAuditLogEntry, SuggestedCommandEntry } from "./adminRecordsTypes.js";
import { recordServerAuditEntry, type GuildAuditLogModelLike } from "./auditLogRepository.js";
import { createdDocument } from "../../shared/persistenceOutcome.js";

export interface GuildSuggestedCommandRecord {
  guildId: string;
  commandName: string;
  description?: string;
  createdBy?: string;
  createdAt?: Date | string;
}

interface SuggestedCommandQueryLike {
  sort: (spec: CollectionSort<"guildSuggestedCommands">) => SuggestedCommandQueryLike;
  skip: (count: number) => SuggestedCommandQueryLike;
  limit: (count: number) => SuggestedCommandQueryLike;
  lean: () => Promise<GuildSuggestedCommandRecord[]>;
}

export interface SuggestedCommandModelLike {
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"guildSuggestedCommands", Filter>, update: CollectionUpdate<"guildSuggestedCommands", Update>, options?: Record<string, unknown>) => Promise<WriteCounts>;
  deleteOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildSuggestedCommands", Filter>) => Promise<{ deletedCount?: number }>;
  deleteMany: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildSuggestedCommands", Filter>) => Promise<{ deletedCount?: number }>;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildSuggestedCommands", Filter>) => SuggestedCommandQueryLike;
}

export const MAX_SUGGESTED_COMMANDS = 100;


function toEntry(doc: GuildSuggestedCommandRecord): SuggestedCommandEntry {
  return {
    commandName: doc.commandName,
    description: doc.description || "",
    createdBy: doc.createdBy || "",
    createdAt: toEntryDate(doc.createdAt)
  };
}

export async function saveSuggestedCommand(
  model: Pick<SuggestedCommandModelLike, "updateOne" | "find" | "deleteMany">,
  guildId: string,
  entry: Omit<SuggestedCommandEntry, "createdAt">
): Promise<{ record: SuggestedCommandEntry; added: boolean; evicted: string[] }> {
  const record: SuggestedCommandEntry = {
    ...entry,
    createdAt: dateNow()
  };
  const result = await model.updateOne(
    { guildId, commandName: record.commandName },
    { $setOnInsert: { description: record.description, createdBy: record.createdBy, createdAt: record.createdAt } },
    { upsert: true }
  );
  if (!createdDocument(result)) return { record, added: false, evicted: [] };
  const overflow = await model.find({ guildId }).sort({ createdAt: -1 }).skip(MAX_SUGGESTED_COMMANDS).limit(MAX_SUGGESTED_COMMANDS).lean();
  const evicted = overflow.map(doc => doc.commandName);
  if (evicted.length > 0) await model.deleteMany({ guildId, commandName: { $in: evicted } });
  return { record, added: true, evicted };
}

export async function listSuggestedCommands(
  model: Pick<SuggestedCommandModelLike, "find">,
  guildId: string,
  limit: number
): Promise<SuggestedCommandEntry[]> {
  const docs = await model.find({ guildId }).sort({ createdAt: -1 }).skip(0).limit(Math.max(0, limit)).lean();
  return docs.map(toEntry);
}

export async function deleteSuggestedCommand(
  model: Pick<SuggestedCommandModelLike, "deleteOne">,
  GuildAuditLogModel: GuildAuditLogModelLike,
  guildId: string,
  name: string,
  audit: Omit<ServerAuditLogEntry, "serverId" | "at">
): Promise<boolean> {
  const normalized = name.trim().replace(/^\/+/, "").replace(/\s+/g, " ").toLowerCase();
  const result = await model.deleteOne({ guildId, commandName: normalized });
  const deleted = (result.deletedCount ?? 0) > 0;
  if (deleted) await recordServerAuditEntry(GuildAuditLogModel, guildId, audit);
  return deleted;
}
