import { REPEATABLE_WRITE } from "../../shared/repeatableWrite.js";
import { resolveDocument, type ModerationGuildModel } from "./moderationModel.js";
import { warningRecords, type WarningRecord } from "./moderationRecords.js";

export const MAX_WARNINGS_PER_MEMBER = 100;
export const MAX_WARN_HISTORY = 10_000;

function warningsWhere(comparison: "$eq" | "$ne", userId: string): Record<string, unknown> {
  return {
    $filter: {
      input: { $ifNull: ["$moderationWarnings", []] },
      as: "entry",
      cond: { [comparison]: ["$$entry.userId", { $literal: userId }] }
    }
  };
}

export async function addWarning(model: ModerationGuildModel, guildId: string, record: WarningRecord & { warningId: string }): Promise<{ count: number; limit: number }> {
  const document = await resolveDocument(model.findOneAndUpdate(
    { _id: guildId },
    [{
      $set: {
        moderationWarnings: {
          $cond: [
            { $in: [{ $literal: record.warningId }, { $ifNull: ["$moderationWarnings.warningId", []] }] },
            "$moderationWarnings",
            {
              $slice: [
                {
                  $concatArrays: [
                    warningsWhere("$ne", record.userId),
                    { $slice: [{ $concatArrays: [warningsWhere("$eq", record.userId), [{ $literal: record }]] }, -MAX_WARNINGS_PER_MEMBER] }
                  ]
                },
                -MAX_WARN_HISTORY
              ]
            }
          ]
        },
        moderationWarnBanLimit: { $ifNull: ["$moderationWarnBanLimit", 0] }
      }
    }],
    { upsert: true, returnDocument: "after", ...REPEATABLE_WRITE }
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
