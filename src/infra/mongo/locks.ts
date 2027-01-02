import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { dateNow, timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { errorMessage, isDuplicateKeyError } from "../../shared/errors.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";

export type LockToken = string;
export type ActiveLocks = Map<string, LockToken>;

type MongoQueryOptions = Record<string, unknown>;

interface CryptoLike {
  randomUUID: () => string;
}

export interface JobLockDocumentLike {
  ownerToken?: string | null;
}

interface MongoWriteResultLike {
  matchedCount?: number;
  modifiedCount?: number;
}

interface JobLockModelLike {
  findOneAndUpdate: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(query: CollectionFilter<"joblocks", Filter>, update: CollectionUpdate<"joblocks", Update>, options: MongoQueryOptions) => Promise<JobLockDocumentLike | null>;
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(query: CollectionFilter<"joblocks", Filter>, update: CollectionUpdate<"joblocks", Update>) => Promise<MongoWriteResultLike>;
  deleteOne: <Filter extends Record<string, unknown>>(query: CollectionFilter<"joblocks", Filter>) => Promise<unknown>;
}

interface LocksContext {
  withMongoRetry: <T>(fn: () => Promise<T>, options?: { label?: string }) => Promise<T>;
  crypto: CryptoLike;
  JobLockModel: JobLockModelLike;
  logger: LoggerFunction;
}

export function createLocks(context: LocksContext) {
  const { crypto, JobLockModel, logger, withMongoRetry } = context;

  const activeLocks: ActiveLocks = new Map();

  async function acquireDbLock(jobName: string, ttlMs = 120000): Promise<LockToken | null> {
    const now = dateNow();
    const expires = new Date(now.getTime() + ttlMs);
    const lockToken = crypto.randomUUID();
    try {
      const lock = await withMongoRetry(() => JobLockModel.findOneAndUpdate(
        { _id: `lock_${jobName}`, $or: [{ lockedUntil: { $lt: now } }, { lockedUntil: null }, { ownerToken: lockToken }] },
        { $set: { lockedUntil: expires, ownerToken: lockToken } },
        { returnDocument: "after", upsert: true, setDefaultsOnInsert: true }
      ), { label: `acquireDbLock:${jobName}` });
      if (lock && lock.ownerToken === lockToken) {
        activeLocks.set(jobName, lockToken);
        return lockToken;
      }
      return null;
    } catch (err) {
      if (isDuplicateKeyError(err)) return null;
      throw err;
    }
  }

  async function renewDbLock(jobName: string, token: LockToken | null, ttlMs = 120000): Promise<boolean> {
    if (!token) return false;
    const expires = new Date(timeNow() + ttlMs);
    const res = await JobLockModel.updateOne(
      { _id: `lock_${jobName}`, ownerToken: token },
      { $set: { lockedUntil: expires } }
    );
    return matchedDocument(res);
  }

  async function releaseDbLock(jobName: string, token: LockToken | null): Promise<void> {
    if (!token) return;
    try {
      await JobLockModel.deleteOne({ _id: `lock_${jobName}`, ownerToken: token });
    } catch (err) {
      logger("WARN", "DB_LOCK", "Eroare la eliberare lock", errorMessage(err));
    } finally {
      if (activeLocks.get(jobName) === token) {
        activeLocks.delete(jobName);
      }
    }
  }

  return {
    activeLocks,
    acquireDbLock,
    renewDbLock,
    releaseDbLock
  };
}
