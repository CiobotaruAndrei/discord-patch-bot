
import type { CollectionFilter, CollectionSort, CollectionUpdate } from "./collectionQueries.js";
import type { LoggerFunction } from "./logging.js";
import { errorMessage } from "./errors.js";
const DISCORD_COMMAND_KINDS = ["sanction", "appeal-lift", "channel-lock"] as const;

type OperationJournalStatus = "pending" | "leased" | "done" | "superseded" | "failed";

interface OperationJournalDoc {
  _id: string;
  kind: string;
  payload?: unknown;
  schemaVersion: number;
  resourceKey: string;
  resourceVersion: string;
  status: OperationJournalStatus;
  attempts: number;
  leaseVersion: number;
  lockedBy?: string | null;
  lockedUntil?: Date | null;
  lastError?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MongoWriteResult {
  matchedCount?: number;
  modifiedCount?: number;
}

interface OperationJournalQuery {
  lean: () => Promise<OperationJournalDoc | null>;
}

interface OperationJournalModelLike {
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"operationJournal", Filter>) => OperationJournalQuery;
  findOneAndUpdate: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"operationJournal", Filter>,
    update: CollectionUpdate<"operationJournal", Update>,
    options: Record<string, unknown>
  ) => OperationJournalQuery;
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"operationJournal", Filter>,
    update: CollectionUpdate<"operationJournal", Update>,
    options?: Record<string, unknown>
  ) => Promise<MongoWriteResult>;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"operationJournal", Filter>) => {
    sort: (spec: CollectionSort<"operationJournal">) => { limit: (count: number) => { lean: () => Promise<OperationJournalDoc[]> } };
  };
}

type OperationExecutor = (payload: unknown, operationId: string) => Promise<void>;

interface JournaledOperationOptions {
  schemaVersion: number;
  resourceKey: string;
  resourceVersion: string;
}

interface CreateOperationJournalDeps<KindMap> {
  JournalModel: OperationJournalModelLike;
  logger: LoggerFunction;
  executors: Readonly<Record<string, OperationExecutor>> & { readonly [K in keyof KindMap]?: OperationExecutor };
  schemaVersions: Readonly<Record<string, number>> & { readonly [K in keyof KindMap]?: number };
  ownerId?: string;
  leaseMs?: number;
  maxAttempts?: number;
}

interface RecoverPendingResult {
  scanned: number;
  recovered: number;
  failed: number;
  superseded: number;
}

interface OperationJournal<KindMap = Record<string, unknown>> {
  runJournaled: <K extends keyof KindMap & string>(key: string, kind: K, payload: KindMap[K], options?: JournaledOperationOptions) => Promise<void>;
  recoverPending: (options: { olderThanMs: number; limit: number; now?: Date }) => Promise<RecoverPendingResult>;
}

class OperationAlreadyRunningError extends Error {
  constructor(key: string) {
    super(`Operatia jurnalizata '${key}' este deja executata de alta instanta`);
    this.name = "OperationAlreadyRunningError";
  }
}

function errorText(err: unknown): string {
  return errorMessage(err);
}

function fallbackVersion(at: Date, key: string): string {
  return `${String(at.getTime()).padStart(20, "0")}:${key}`;
}

export { DISCORD_COMMAND_KINDS, OperationAlreadyRunningError, errorText, fallbackVersion };
export type {
  OperationJournal,
  OperationJournalDoc,
  OperationJournalModelLike,
  OperationJournalQuery,
  OperationJournalStatus,
  OperationExecutor,
  JournaledOperationOptions,
  CreateOperationJournalDeps,
  RecoverPendingResult
};
