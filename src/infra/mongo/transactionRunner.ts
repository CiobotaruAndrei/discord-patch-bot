"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import type { TransactionRunner, TransactionSession, TransactionSupport } from "../../shared/transactionPort.js";

type SessionLike = TransactionSession & {
  withTransaction?: (fn: () => Promise<void>) => Promise<unknown>;
};

type MongooseLike = {
  startSession?: () => Promise<SessionLike>;
  connection?: {
    db?: { admin: () => { command: (cmd: Record<string, unknown>) => Promise<Record<string, unknown>> } } | null | undefined;
  };
};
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
  logger: LoggerFunction
): TransactionRunner {
  const transactional = support === "replica-set" || support === "sharded";

  return {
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
        const outcomes: { value: T }[] = [];
        await session.withTransaction(async () => {
          outcomes.splice(0, outcomes.length, { value: await work(session) });
        });
        const [outcome] = outcomes;
        if (!outcome) throw new Error(`tranzactia '${label}' s-a incheiat fara sa produca un rezultat`);
        return outcome.value;
      } catch (err) {
        logger("WARN", "MONGO_TX", `Tranzactia '${label}' a esuat; jurnalul de operatii ramane calea de recuperare`, err);
        throw err;
      } finally {
        await session.endSession();
      }
    }
  };
}

export function createDeferredTransactionRunner(mongoose: MongooseLike, logger: LoggerFunction): TransactionRunner {
  let resolved: TransactionRunner | null = null;

  async function ensure(): Promise<TransactionRunner> {
    if (resolved) return resolved;
    const detected = await detectTransactionSupport(mongoose);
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
    atomic: async (label, work) => (await ensure()).atomic(label, work)
  };
}
