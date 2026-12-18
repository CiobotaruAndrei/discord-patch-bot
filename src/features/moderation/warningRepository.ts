import { resolveDocument, type ModerationGuildModel } from "./moderationModel.js";
import { warningRecords, type WarningRecord } from "./moderationRecords.js";

export const MAX_WARN_HISTORY = 500;

export async function addWarning(model: ModerationGuildModel, guildId: string, record: WarningRecord): Promise<{ count: number; limit: number }> {
  const document = await resolveDocument(model.findOneAndUpdate(
    { _id: guildId },
    [{
      $set: {
        moderationWarnings: {
          $slice: [
            { $concatArrays: [{ $ifNull: ["$moderationWarnings", []] }, [{ $literal: record }]] },
            -MAX_WARN_HISTORY
          ]
        },
        moderationWarnBanLimit: { $ifNull: ["$moderationWarnBanLimit", 0] }
      }
    }],
    { upsert: true, returnDocument: "after" }
  ));
  const warnings = warningRecords(document?.moderationWarnings);
  const limit = typeof document?.moderationWarnBanLimit === "number" ? document.moderationWarnBanLimit : 0;
  return { count: warnings.filter(item => item.userId === record.userId).length, limit };
}

export async function removeWarning(
  model: ModerationGuildModel,
  guildId: string,
  userId: string
): Promise<{ removed: boolean; remaining: number }> {
  const document = await resolveDocument(model.findOneAndUpdate(
    { _id: guildId, "moderationWarnings.userId": userId },
    [{
      $set: {
        moderationWarnings: {
          $let: {
            vars: { reversed: { $reverseArray: { $ifNull: ["$moderationWarnings", []] } } },
            in: {
              $let: {
                vars: {
                  index: {
                    $indexOfArray: [
                      { $map: { input: "$$reversed", as: "entry", in: "$$entry.userId" } },
                      userId
                    ]
                  }
                },
                in: {
                  $reverseArray: {
                    $concatArrays: [
                      {
                        $cond: [
                          { $eq: ["$$index", 0] },
                          [],
                          { $slice: ["$$reversed", 0, "$$index"] }
                        ]
                      },
                      {
                        $slice: [
                          "$$reversed",
                          { $add: ["$$index", 1] },
                          { $size: "$$reversed" }
                        ]
                      }
                    ]
                  }
                }
              }
            }
          }
        }
      }
    }],
    { returnDocument: "after" }
  ));
  if (!document) return { removed: false, remaining: 0 };
  return {
    removed: true,
    remaining: warningRecords(document.moderationWarnings).filter(item => item.userId === userId).length
  };
}

export async function removeWarningById(
  model: ModerationGuildModel,
  guildId: string,
  warningId: string
): Promise<boolean> {
  const document = await resolveDocument(model.findOneAndUpdate(
    { _id: guildId, "moderationWarnings.warningId": warningId },
    { $pull: { moderationWarnings: { warningId } } },
    { returnDocument: "after" }
  ));
  return document !== null;
}

export async function setWarnBanLimit(model: ModerationGuildModel, guildId: string, limit: number): Promise<number> {
  const previous = await resolveDocument(model.findOneAndUpdate(
    { _id: guildId },
    { $set: { moderationWarnBanLimit: limit } },
    { upsert: true, returnDocument: "before" }
  ));
  return typeof previous?.moderationWarnBanLimit === "number" ? previous.moderationWarnBanLimit : 0;
}

export async function setWarningChannel(model: ModerationGuildModel, guildId: string, channelId: string): Promise<void> {
  await model.updateOne(
    { _id: guildId },
    { $set: { warningChannelId: channelId } },
    { upsert: true }
  );
}
