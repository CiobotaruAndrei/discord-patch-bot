import { guildEntry, guildPath } from "../guild-config/guildDocumentWrites.js";
import { REPEATABLE_WRITE } from "../../shared/repeatableWrite.js";
import { dateNow } from "../../shared/clock.js";
import { resolveDocument, type ModerationGuildModel } from "./moderationModel.js";
import type { ModerationRecord, SanctionField } from "./moderationRecords.js";

function pullExpired(now: Date) {
  return {
    $pull: {
      moderationTimeouts: { expiresAt: { $ne: null, $lte: now } },
      moderationMutes: { expiresAt: { $ne: null, $lte: now } }
    }
  };
}

export async function cleanupExpiredSanctions(model: ModerationGuildModel, guildId: string, now = dateNow()): Promise<void> {
  await model.updateOne({ _id: guildId }, pullExpired(now));
}

export async function cleanupExpiredModeration(model: ModerationGuildModel, now = dateNow()): Promise<void> {
  if (!model.updateMany) return;
  const expiredFilter = {
    $or: [
      { "moderationTimeouts.expiresAt": { $lte: now } },
      { "moderationMutes.expiresAt": { $lte: now } }
    ]
  };
  if (model.find) {
    const query = model.find(expiredFilter, { _id: 1 });
    const matched = "lean" in query ? await query.lean() : await query;
    const ids: string[] = [];
    for (const doc of matched) {
      if (typeof doc._id === "string" && doc._id.length > 0) ids.push(doc._id);
    }
    if (ids.length === 0) return;
    await model.updateMany({ _id: { $in: ids }, ...expiredFilter }, pullExpired(now));
    return;
  }
  await model.updateMany(expiredFilter, pullExpired(now));
}

function withoutMember(field: SanctionField, userId: string) {
  return { $filter: { input: { $ifNull: [`$${field}`, []] }, as: "entry", cond: { $ne: ["$$entry.userId", userId] } } };
}

function withRecord(field: SanctionField, record: ModerationRecord) {
  return { $concatArrays: [withoutMember(field, record.userId), [{ $literal: record }]] };
}

export async function saveTimeout(model: ModerationGuildModel, guildId: string, record: ModerationRecord): Promise<void> {
  await model.updateOne(
    { _id: guildId },
    [{
      $set: {
        moderationTimeouts: withRecord("moderationTimeouts", record),
        moderationMutes: withoutMember("moderationMutes", record.userId)
      }
    }],
    { upsert: true, ...REPEATABLE_WRITE }
  );
}

export async function saveMute(model: ModerationGuildModel, guildId: string, record: ModerationRecord): Promise<void> {
  await model.updateOne(
    { _id: guildId },
    [{
      $set: {
        moderationMutes: withRecord("moderationMutes", record),
        moderationTimeouts: withoutMember("moderationTimeouts", record.userId)
      }
    }],
    { upsert: true, ...REPEATABLE_WRITE }
  );
}

export async function removeModeration(
  model: ModerationGuildModel,
  guildId: string,
  field: SanctionField,
  userId: string
): Promise<boolean> {
  const document = await resolveDocument(model.findOneAndUpdate(
    { _id: guildId, ...guildPath(field, "userId", userId) },
    { $pull: guildEntry(field, { userId }) },
    { returnDocument: "after" }
  ));
  return document !== null;
}

export async function pullModerationRecords(
  model: ModerationGuildModel,
  guildId: string,
  timeoutUserIds: readonly string[],
  muteUserIds: readonly string[]
): Promise<number> {
  const timeoutIds = [...new Set(timeoutUserIds.filter(id => id.length > 0))];
  const muteIds = [...new Set(muteUserIds.filter(id => id.length > 0))];
  if (timeoutIds.length === 0 && muteIds.length === 0) return 0;
  const pull: { [Field in SanctionField]?: object } = {};
  if (timeoutIds.length > 0) pull.moderationTimeouts = { userId: { $in: timeoutIds } };
  if (muteIds.length > 0) pull.moderationMutes = { userId: { $in: muteIds } };
  await model.updateOne({ _id: guildId }, { $pull: pull });
  return timeoutIds.length + muteIds.length;
}
