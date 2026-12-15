"use strict";

import type { TransactionRunner, TransactionSession, TransactionSupport } from "../../shared/transactionPort.js";

type Logger = (level: string, context: string, message: string, meta?: unknown) => void;

type SessionLike = TransactionSession & {
  withTransaction?(fn: () => Promise<void>): Promise<unknown>;
};

type MongooseLike = {
  startSession?: () => Promise<SessionLike>;
  connection?: {
    db?: { admin(): { command(cmd: Record<string, unknown>): Promise<Record<string, unknown>> } } | null;
  };
};

export type { TransactionRunner, TransactionSupport } from "../../shared/transactionPort.js";

export async function detectTransactionSupport(mongoose: MongooseLike): Promise<TransactionSupport> {
  const admin = mongoose.connection?.db?.admin?.();
  if (!admin) return "unknown";
  try {
    const hello = await admin.command({ hello: 1 });
    if (typeof hello.setName === "string" && hello.setName.length > 0) return "replica-set";
    if (hello.msg === "isdbgrid") return "sharded";
    return "standalone";
  } catch {
    return "unknown";
  }
}

export function createTransactionRunner(
  mongoose: MongooseLike,
  support: TransactionSupport,
  logger: Logger
): TransactionRunner {
  const transactional = support === "replica-set" || support === "sharded";

  return {
    support: () => support,
    async atomic<T>(label: string, work: (session: SessionLike | null) => Promise<T>): Promise<T> {
      if (!transactional || typeof mongoose.startSession !== "function") {
        return await work(null);
      }
      const session = await mongoose.startSession();
      if (typeof session.withTransaction !== "function") {
        await session.endSession();
        return await work(null);
      }
      try {
        const outcomes: T[] = [];
        await session.withTransaction(async () => {
          outcomes.splice(0, outcomes.length, await work(session));
        });
        if (outcomes.length === 0) throw new Error(`tranzactia '${label}' s-a incheiat fara sa produca un rezultat`);
        return outcomes[0];
      } catch (err) {
        logger("WARN", "MONGO_TX", `Tranzactia '${label}' a esuat; jurnalul de operatii ramane calea de recuperare`, err);
        throw err;
      } finally {
        await session.endSession();
      }
    }
  };
}

export function createDeferredTransactionRunner(mongoose: MongooseLike, logger: Logger): TransactionRunner {
  let resolved: TransactionRunner | null = null;
  let detected: TransactionSupport = "unknown";

  async function ensure(): Promise<TransactionRunner> {
    if (resolved) return resolved;
    detected = await detectTransactionSupport(mongoose);
    const runner = createTransactionRunner(mongoose, detected, logger);
    if (detected === "unknown") {
      logger("WARN", "MONGO_TX", "Suportul pentru tranzactii nu a putut fi detectat; operatia ruleaza secvential si detectia se reia la urmatoarea");
      return runner;
    }
    resolved = runner;
    logger("INFO", "MONGO_TX", `Suport tranzactii detectat: ${detected}`);
    return runner;
  }

  return {
    support: () => detected,
    atomic: async (label, work) => (await ensure()).atomic(label, work)
  };
}
