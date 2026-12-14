import { dateOrNull, numberOrNull, recordsIn, textOf, textOrNull } from "../../shared/unknownValues.js";

export type ModerationRecord = {
  schemaVersion?: number;
  userId: string;
  username: string;
  moderatorId: string;
  appliedAt: Date;
  expiresAt?: Date | null;
  reason?: string;
};

export type WarningRecord = {
  schemaVersion?: number;
  warningId?: string;
  userId: string;
  username: string;
  moderatorId: string;
  warnedAt: Date;
};

export type SanctionField = "moderationTimeouts" | "moderationMutes";

export function moderationRecords(value: unknown): ModerationRecord[] {
  return recordsIn(value).flatMap(record => {
    const userId = textOrNull(record.userId);
    if (userId === null) return [];
    const schemaVersion = numberOrNull(record.schemaVersion);
    const reason = textOrNull(record.reason);
    return [{
      ...(schemaVersion === null ? {} : { schemaVersion }),
      userId,
      username: textOf(record.username),
      moderatorId: textOf(record.moderatorId),
      appliedAt: dateOrNull(record.appliedAt) ?? new Date(0),
      expiresAt: dateOrNull(record.expiresAt),
      ...(reason === null ? {} : { reason })
    }];
  });
}

export function warningRecords(value: unknown): WarningRecord[] {
  return recordsIn(value).flatMap(record => {
    const userId = textOrNull(record.userId);
    if (userId === null) return [];
    const schemaVersion = numberOrNull(record.schemaVersion);
    const warningId = textOrNull(record.warningId);
    return [{
      ...(schemaVersion === null ? {} : { schemaVersion }),
      ...(warningId === null ? {} : { warningId }),
      userId,
      username: textOf(record.username),
      moderatorId: textOf(record.moderatorId),
      warnedAt: dateOrNull(record.warnedAt) ?? new Date(0)
    }];
  });
}
