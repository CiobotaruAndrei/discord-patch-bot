import type { CollectionFilter, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import { dateOrNull, isRecord, memberOf, recordOf, textOf, textOrNull } from "../../shared/unknownValues.js";
import { createdDocument, updatedDocument, type WriteCounts } from "../../shared/persistenceOutcome.js";

export const CASE_SANCTIONS = ["timeout", "mute", "kick", "ban", "warn"] as const;
export type CaseSanction = (typeof CASE_SANCTIONS)[number];

export const SUBMITTED_APPEAL_STATUSES = ["pending", "accepted", "rejected"] as const;
export const APPEAL_STATUSES = ["none", ...SUBMITTED_APPEAL_STATUSES] as const;
type AppealStatus = (typeof APPEAL_STATUSES)[number];
export type AppealDecision = Extract<AppealStatus, "accepted" | "rejected">;

const DAY_MS = 86_400_000;
const CASE_RETENTION_MS = 180 * DAY_MS;
const MAX_MEMBER_CASES_READ = 20;

export interface ModerationCase {
  _id: string;
  guildId: string;
  guildName: string;
  userId: string;
  sanction: CaseSanction;
  reason: string;
  appliedAt: Date;
  expiresAt: Date | null;
  liftAt: Date | null;
  banReason: string | null;
  warningId: string | null;
  appealStatus: AppealStatus;
  appealText: string;
  appealedAt: Date | null;
  appealDecidedBy: string | null;
}

export interface ModerationCaseModelLike {
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildModerationCases", Filter>) => { lean: () => PromiseLike<unknown> };
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildModerationCases", Filter>) => {
    sort: (spec: CollectionSort<"guildModerationCases">) => { limit: (count: number) => { lean: () => PromiseLike<readonly unknown[]> } };
  };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"guildModerationCases", Filter>, update: CollectionUpdate<"guildModerationCases", Update>, options?: Record<string, unknown>) => PromiseLike<WriteCounts | null | undefined>;
  updateMany: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"guildModerationCases", Filter>, update: CollectionUpdate<"guildModerationCases", Update>) => PromiseLike<unknown>;
  deleteOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildModerationCases", Filter>) => PromiseLike<unknown>;
}

export type NewModerationCase = Pick<ModerationCase, "_id" | "guildId" | "guildName" | "userId" | "sanction" | "reason" | "appliedAt" | "expiresAt" | "warningId">;

function decodeModerationCase(document: unknown): ModerationCase | null {
  if (!isRecord(document)) return null;
  const sanction = memberOf(CASE_SANCTIONS, document.sanction);
  const appealStatus = memberOf(APPEAL_STATUSES, document.appealStatus);
  const appliedAt = dateOrNull(document.appliedAt);
  const id = textOf(document._id);
  const guildId = textOf(document.guildId);
  const userId = textOf(document.userId);
  if (!id || !guildId || !userId || !sanction || !appealStatus || !appliedAt) return null;
  return {
    _id: id,
    guildId,
    guildName: textOf(document.guildName) || guildId,
    userId,
    sanction,
    appealStatus,
    appliedAt,
    reason: textOf(document.reason),
    expiresAt: dateOrNull(document.expiresAt),
    liftAt: dateOrNull(document.liftAt),
    banReason: textOrNull(document.banReason),
    warningId: textOrNull(document.warningId),
    appealText: textOf(document.appealText),
    appealedAt: dateOrNull(document.appealedAt),
    appealDecidedBy: textOrNull(document.appealDecidedBy)
  };
}

export function createModerationCaseRepository(model: ModerationCaseModelLike) {
  async function read(caseId: string): Promise<ModerationCase | null> {
    return decodeModerationCase(await model.findOne({ _id: caseId }).lean());
  }

  async function open(input: NewModerationCase): Promise<void> {
    const document = {
      ...input,
      liftAt: input.sanction === "ban" ? input.expiresAt : null,
      banReason: null,
      appealStatus: "none",
      appealText: "",
      appealedAt: null,
      appealDecidedBy: null,
      purgeAt: new Date((input.expiresAt ?? input.appliedAt).getTime() + CASE_RETENTION_MS)
    };
    const created = await model.updateOne({ _id: input._id }, { $setOnInsert: document }, { upsert: true });
    if (!createdDocument(created)) throw new Error("Sanctiunea nu a putut fi inregistrata.");
  }

  async function discard(caseId: string): Promise<void> {
    await model.deleteOne({ _id: caseId });
  }

  async function rememberBanReason(caseId: string, banReason: string): Promise<void> {
    await model.updateOne({ _id: caseId }, { $set: { banReason } });
  }

  async function dueBans(now: Date, limit: number): Promise<ModerationCase[]> {
    const documents = await model.find({ liftAt: { $type: "date", $lte: now } }).sort({ liftAt: 1 }).limit(limit).lean();
    return documents.flatMap(document => decodeModerationCase(document) ?? []);
  }

  async function isNewestBan(record: ModerationCase): Promise<boolean> {
    const newest = await model.find({ guildId: record.guildId, userId: record.userId, sanction: "ban" }).sort({ appliedAt: -1 }).limit(1).lean();
    return recordOf(newest[0])._id === record._id;
  }

  async function cancelPlannedUnbans(guildId: string, userId: string): Promise<void> {
    await model.updateMany({ guildId, userId, liftAt: { $ne: null } }, { $set: { liftAt: null } });
  }

  async function cancelPlannedUnban(caseId: string): Promise<void> {
    await model.updateOne({ _id: caseId }, { $set: { liftAt: null } });
  }

  async function postponeUnban(caseId: string, liftAt: Date): Promise<void> {
    await model.updateOne({ _id: caseId, liftAt: { $ne: null } }, { $set: { liftAt } });
  }

  async function sanctionsOf(userId: string, limit: number): Promise<ModerationCase[]> {
    const documents = await model.find({ userId }).sort({ appliedAt: -1 }).limit(limit).lean();
    return documents.flatMap(document => decodeModerationCase(document) ?? []);
  }

  async function openedAt(guildId: string, userId: string, appliedAt: Date): Promise<ModerationCase[]> {
    const documents = await model.find({ guildId, userId, appliedAt }).sort({ appliedAt: -1 }).limit(MAX_MEMBER_CASES_READ).lean();
    return documents.flatMap(document => decodeModerationCase(document) ?? []);
  }

  async function acceptedTimeoutsOf(guildId: string, userId: string, after: Date): Promise<ModerationCase[]> {
    const documents = await model.find({ guildId, userId, sanction: { $in: ["timeout", "mute"] }, appealStatus: "accepted", expiresAt: { $gt: after } })
      .sort({ appliedAt: -1 }).limit(MAX_MEMBER_CASES_READ).lean();
    return documents.flatMap(document => decodeModerationCase(document) ?? []);
  }

  async function appealsOf(guildId: string, status: (typeof SUBMITTED_APPEAL_STATUSES)[number] | null | undefined, limit: number): Promise<ModerationCase[]> {
    const documents = await model.find({ guildId, appealedAt: { $type: "date" }, ...(status ? { appealStatus: status } : {}) })
      .sort({ appealedAt: status === "pending" ? 1 : -1 }).limit(limit).lean();
    return documents.flatMap(document => decodeModerationCase(document) ?? []);
  }

  async function submitAppeal(caseId: string, userId: string, appealText: string, appealedAt: Date): Promise<boolean> {
    return updatedDocument(await model.updateOne(
      { _id: caseId, userId, appealStatus: "none" },
      { $set: { appealStatus: "pending", appealText, appealedAt } }
    ));
  }

  async function decideAppeal(guildId: string, caseId: string, decision: AppealDecision, moderatorId: string): Promise<boolean> {
    return updatedDocument(await model.updateOne(
      { _id: caseId, guildId, appealStatus: "pending" },
      { $set: { appealStatus: decision, appealDecidedBy: moderatorId } }
    ));
  }

  async function reopenAppeal(caseId: string): Promise<void> {
    await model.updateOne({ _id: caseId }, { $set: { appealStatus: "pending", appealDecidedBy: null } });
  }

  return {
    read, open, discard, rememberBanReason, dueBans, isNewestBan, cancelPlannedUnbans, cancelPlannedUnban, postponeUnban,
    sanctionsOf, openedAt, acceptedTimeoutsOf, appealsOf, submitAppeal, decideAppeal, reopenAppeal
  };
}

export type ModerationCaseRepository = ReturnType<typeof createModerationCaseRepository>;
