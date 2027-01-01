import { dateOrNull, isRecord, memberOf, textOf, textOrNull } from "../../shared/unknownValues.js";
import { CASE_SANCTIONS, type CaseSanction } from "./moderationCaseRepository.js";
import { moderationRecords, type ModerationRecord } from "./moderationRecords.js";

export type Silence = "timeout" | "mute";

export interface SanctionIntent {
  guildId: string;
  userId: string;
  username: string;
  moderatorId: string;
  sanction: CaseSanction;
  reason: string | null;
  appliedAt: Date;
  expiresAt: Date | null;
  warningId: string | null;
  previous: { kind: Silence; record: ModerationRecord } | null;
  banReasonBefore: string | null;
}

export type SanctionStep = Pick<SanctionIntent, "sanction" | "appliedAt"> & Partial<Pick<SanctionIntent, "expiresAt" | "warningId" | "previous" | "banReasonBefore">> & { reason: string | undefined };

export type RecordSanctionIntent = <Result>(step: SanctionStep, work: () => Promise<Result>) => Promise<Result>;

export function sanctionIntentOf(subject: Pick<SanctionIntent, "guildId" | "userId" | "username" | "moderatorId">, step: SanctionStep): SanctionIntent {
  return { ...subject, expiresAt: null, warningId: null, previous: null, banReasonBefore: null, ...step, reason: step.reason ?? null };
}

function previousSilence(value: unknown): SanctionIntent["previous"] {
  if (!isRecord(value)) return null;
  const kind = memberOf(["timeout", "mute"], value.kind);
  const [record] = moderationRecords([value.record]);
  return kind && record ? { kind, record } : null;
}

export function decodeSanctionIntent(value: unknown): SanctionIntent | null {
  if (!isRecord(value)) return null;
  const guildId = textOf(value.guildId);
  const userId = textOf(value.userId);
  const sanction = memberOf(CASE_SANCTIONS, value.sanction);
  const appliedAt = dateOrNull(value.appliedAt);
  if (!guildId || !userId || !sanction || !appliedAt) return null;
  return {
    guildId, userId, sanction, appliedAt,
    username: textOf(value.username) || userId,
    moderatorId: textOf(value.moderatorId),
    reason: textOrNull(value.reason),
    expiresAt: dateOrNull(value.expiresAt),
    warningId: textOrNull(value.warningId),
    previous: previousSilence(value.previous),
    banReasonBefore: textOrNull(value.banReasonBefore)
  };
}
