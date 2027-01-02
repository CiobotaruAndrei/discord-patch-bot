"use strict";

import type { CollectionDocument, CollectionFilter, CollectionSort } from "../../shared/collectionQueries.js";
import { requiredId } from "../../shared/knownIds.js";
import { fieldOf } from "../../shared/unknownValues.js";
import { dateNow } from "../../shared/clock.js";
import { isDuplicateKeyError } from "../../shared/errors.js";
import { createHash } from "node:crypto";
import { textFrom } from "../../shared/plainValues.js";

export interface BugReportRecord {
  id: string;
  guildId: string;
  reportType: string;
  gameKey: string;
  description: string;
  authorId: string;
  createdAt: Date;
}

export interface UserComplaintRecord {
  id: string;
  guildId: string;
  reporterId: string;
  targetId: string;
  reason: string;
  createdAt: Date;
}

type LeanRecord = Record<string, unknown>;

interface FindOneQuery {
  lean: () => Promise<LeanRecord | null>;
}

interface FindManyQuery {
  sort: (spec: CollectionSort<"bugReports" | "userComplaints">) => { limit: (value: number) => { lean: () => Promise<LeanRecord[]> } };
}

interface ReportModelLike {
  create: (doc: CollectionDocument<"bugReports" | "userComplaints">) => Promise<unknown>;
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"bugReports" | "userComplaints", Filter>) => FindOneQuery;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"bugReports" | "userComplaints", Filter>) => FindManyQuery;
  deleteOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"bugReports" | "userComplaints", Filter>) => Promise<{ deletedCount?: number }>;
}

interface ReportRepositoryDeps {
  BugReportModel: ReportModelLike;
  UserComplaintModel: ReportModelLike;
}

export type SaveReportResult<T> = { created: true; record: T } | { created: false; record: T };

const REPORT_ID = /^[0-9a-f]{24}$/i;

function normalizeText(value: unknown, maxLength: number): string {
  return textFrom(value).replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function dedupeKey(parts: readonly string[]): string {
  return createHash("sha256").update(parts.map(part => part.toLocaleLowerCase("ro-RO")).join("\u0000")).digest("hex");
}


function dateOf(value: unknown): Date {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(textFrom(value));
  return Number.isFinite(date.getTime()) ? date : dateNow();
}

function bugFrom(value: LeanRecord, guildId: string): BugReportRecord {
  return {
    id: requiredId(value._id, "report._id"),
    guildId,
    reportType: normalizeText(value.reportType, 100),
    gameKey: normalizeText(value.gameKey, 100),
    description: normalizeText(value.description, 1000),
    authorId: normalizeText(value.authorId, 40),
    createdAt: dateOf(value.createdAt)
  };
}

function complaintFrom(value: LeanRecord, guildId: string): UserComplaintRecord {
  return {
    id: requiredId(value._id, "report._id"),
    guildId,
    reporterId: normalizeText(value.reporterId, 40),
    targetId: normalizeText(value.targetId, 40),
    reason: normalizeText(value.reason, 1000),
    createdAt: dateOf(value.createdAt)
  };
}

export function createReportRepository(deps: ReportRepositoryDeps) {
  const { BugReportModel, UserComplaintModel } = deps;

  async function saveBug(input: { guildId: string; reportType: string; gameKey: string; description: string; authorId: string }): Promise<SaveReportResult<BugReportRecord>> {
    const guildId = normalizeText(input.guildId, 40);
    const reportType = normalizeText(input.reportType, 100);
    const gameKey = normalizeText(input.gameKey, 100);
    const description = normalizeText(input.description, 1000);
    const authorId = normalizeText(input.authorId, 40);
    const key = dedupeKey([reportType, gameKey, description]);
    const existing = await BugReportModel.findOne({ guildId, dedupeKey: key }).lean();
    if (existing) return { created: false, record: bugFrom(existing, guildId) };
    const createdAt = dateNow();
    try {
      const created = await BugReportModel.create({ guildId, reportType, gameKey, description, authorId, dedupeKey: key, createdAt });
      const record = bugFrom({ _id: requiredId(fieldOf(created, "_id"), "report._id"), guildId, reportType, gameKey, description, authorId, createdAt }, guildId);
      return { created: true, record };
    } catch (error: unknown) {
      if (!isDuplicateKeyError(error)) throw error;
      const raced = await BugReportModel.findOne({ guildId, dedupeKey: key }).lean();
      if (!raced) throw error;
      return { created: false, record: bugFrom(raced, guildId) };
    }
  }

  async function saveComplaint(input: { guildId: string; reporterId: string; targetId: string; reason: string }): Promise<SaveReportResult<UserComplaintRecord>> {
    const guildId = normalizeText(input.guildId, 40);
    const reporterId = normalizeText(input.reporterId, 40);
    const targetId = normalizeText(input.targetId, 40);
    const reason = normalizeText(input.reason, 1000);
    const key = dedupeKey([reporterId, targetId, reason]);
    const existing = await UserComplaintModel.findOne({ guildId, dedupeKey: key }).lean();
    if (existing) return { created: false, record: complaintFrom(existing, guildId) };
    const createdAt = dateNow();
    try {
      const created = await UserComplaintModel.create({ guildId, reporterId, targetId, reason, dedupeKey: key, createdAt });
      const record = complaintFrom({ _id: requiredId(fieldOf(created, "_id"), "report._id"), guildId, reporterId, targetId, reason, createdAt }, guildId);
      return { created: true, record };
    } catch (error: unknown) {
      if (!isDuplicateKeyError(error)) throw error;
      const raced = await UserComplaintModel.findOne({ guildId, dedupeKey: key }).lean();
      if (!raced) throw error;
      return { created: false, record: complaintFrom(raced, guildId) };
    }
  }

  async function listBugs(guildId: string): Promise<BugReportRecord[]> {
    const normalizedGuildId = normalizeText(guildId, 40);
    const docs = await BugReportModel.find({ guildId: normalizedGuildId }).sort({ createdAt: -1 }).limit(500).lean();
    return docs.map(doc => bugFrom(doc, normalizedGuildId));
  }

  async function listComplaints(guildId: string): Promise<UserComplaintRecord[]> {
    const normalizedGuildId = normalizeText(guildId, 40);
    const docs = await UserComplaintModel.find({ guildId: normalizedGuildId }).sort({ createdAt: -1 }).limit(500).lean();
    return docs.map(doc => complaintFrom(doc, normalizedGuildId));
  }

  async function removeBug(guildId: string, id: string): Promise<boolean> {
    if (!REPORT_ID.test(id)) return false;
    const result = await BugReportModel.deleteOne({ _id: id, guildId: normalizeText(guildId, 40) });
    return Number(result.deletedCount || 0) > 0;
  }

  async function removeComplaint(guildId: string, id: string): Promise<boolean> {
    if (!REPORT_ID.test(id)) return false;
    const result = await UserComplaintModel.deleteOne({ _id: id, guildId: normalizeText(guildId, 40) });
    return Number(result.deletedCount || 0) > 0;
  }

  return { saveBug, saveComplaint, listBugs, listComplaints, removeBug, removeComplaint };
}
