import { resolveDocument, type ModerationGuildModel } from "./moderationModel.js";
import type { ModerationRecord, SanctionField } from "./moderationRecords.js";

function pullExpired(now: Date): Record<string, unknown> {
  return {
    $pull: {
      moderationTimeouts: { expiresAt: { $ne: null, $lte: now } },
      moderationMutes: { expiresAt: { $ne: null, $lte: now } }
    }
  };
}

export async function cleanupExpiredSanctions(model: ModerationGuildModel, guildId: string, now = new Date()): Promise<void> {
  await model.updateOne({ _id: guildId }, pullExpired(now));
}

export async function cleanupExpiredModeration(model: ModerationGuildModel, now = new Date()): Promise<void> {
  if (!model.updateMany) return;
  const expiredFilter: Record<string, unknown> = {
    $or: [
      { "moderationTimeouts.expiresAt": { $lte: now } },
      { "moderationMutes.expiresAt": { $lte: now } }
    ]
  };
  let targetFilter: Record<string, unknown> = expiredFilter;
  if (model.find) {
    const query = model.find(expiredFilter, { _id: 1 });
    const matched = "lean" in query ? await query.lean() : await query;
    const ids: string[] = [];
    for (const doc of matched) {
      if (typeof doc._id === "string" && doc._id.length > 0) ids.push(doc._id);
    }
    if (ids.length === 0) return;
    targetFilter = { _id: { $in: ids }, ...expiredFilter };
  }
  await model.updateMany(targetFilter, pullExpired(now));
}

function saveRecordPipeline(
  targetField: SanctionField,
  otherField: SanctionField,
  record: ModerationRecord
): readonly Record<string, unknown>[] {
  return [{
    $set: {
      [targetField]: {
        $concatArrays: [
          {
            $filter: {
              input: { $ifNull: [`$${targetField}`, []] },
              as: "entry",
              cond: { $ne: ["$$entry.userId", record.userId] }
            }
          },
          [{ $literal: record }]
        ]
      },
      [otherField]: {
        $filter: {
          input: { $ifNull: [`$${otherField}`, []] },
          as: "entry",
          cond: { $ne: ["$$entry.userId", record.userId] }
        }
      }
    }
  }];
}

export async function saveTimeout(model: ModerationGuildModel, guildId: string, record: ModerationRecord): Promise<void> {
  await model.updateOne(
    { _id: guildId },
    saveRecordPipeline("moderationTimeouts", "moderationMutes", record),
    { upsert: true }
  );
}

export async function saveMute(model: ModerationGuildModel, guildId: string, record: ModerationRecord): Promise<void> {
  await model.updateOne(
    { _id: guildId },
    saveRecordPipeline("moderationMutes", "moderationTimeouts", record),
    { upsert: true }
  );
}

export async function removeModeration(
  model: ModerationGuildModel,
  guildId: string,
  field: SanctionField,
  userId: string
): Promise<boolean> {
  const document = await resolveDocument(model.findOneAndUpdate(
    { _id: guildId, [`${field}.userId`]: userId },
    { $pull: { [field]: { userId } } },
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
  const pull: Record<string, object> = {};
  if (timeoutIds.length > 0) pull.moderationTimeouts = { userId: { $in: timeoutIds } };
  if (muteIds.length > 0) pull.moderationMutes = { userId: { $in: muteIds } };
  await model.updateOne({ _id: guildId }, { $pull: pull });
  return timeoutIds.length + muteIds.length;
}
