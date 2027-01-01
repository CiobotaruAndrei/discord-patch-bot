import { randomUUID } from "node:crypto";

import { dateNow } from "./clock.js";
import { createFailureLog } from "./failureLog.js";
import type { LoggerFunction } from "./logging.js";
import { DISCORD_COMMAND_KINDS, type OperationExecutor, type OperationJournalModelLike, type RecoverPendingResult } from "./operationJournalContracts.js";
import { createOperationExecution } from "./operationJournalExecution.js";
import { createOperationRecovery } from "./operationJournalRecovery.js";
import { createOperationJournalStore } from "./operationJournalStore.js";

type DiscordCommandKind = (typeof DISCORD_COMMAND_KINDS)[number];

interface UnfinishedCommandsDeps {
  OperationJournalModel: OperationJournalModelLike;
  logger: LoggerFunction;
}

export const INTENT_SCHEMA_VERSION = 1;
const LEASE_MS = 60_000;
const SETTLE_AFTER_MS = 30_000;
const SETTLE_LIMIT = 100;
const MAX_ATTEMPTS = 300;
const finishedButNotMarked = new WeakMap<OperationJournalModelLike, Set<string>>();

function finishedIn(model: OperationJournalModelLike): Set<string> {
  const known = finishedButNotMarked.get(model) ?? new Set<string>();
  finishedButNotMarked.set(model, known);
  return known;
}

function createIntentJournal({ OperationJournalModel, logger }: UnfinishedCommandsDeps) {
  const schemaVersionFor = (): number => INTENT_SCHEMA_VERSION;
  const store = createOperationJournalStore({ JournalModel: OperationJournalModel, ownerId: randomUUID(), leaseMs: LEASE_MS, maxAttempts: MAX_ATTEMPTS, schemaVersionFor, kinds: { $in: DISCORD_COMMAND_KINDS } });
  return { store, execution: createOperationExecution({ store, leaseMs: LEASE_MS, schemaVersionFor }), logger };
}

export function createCommandIntents(deps: UnfinishedCommandsDeps) {
  const failures = createFailureLog(deps.logger, "OP_JOURNAL");
  const { store, execution } = createIntentJournal(deps);
  const finished = finishedIn(deps.OperationJournalModel);

  async function open(key: string, kind: DiscordCommandKind, intent: unknown) {
    const at = dateNow();
    await store.ensurePending(key, kind, intent, at);
    return store.claim(key, at);
  }

  return async function recorded<Result>(kind: DiscordCommandKind, intent: object, work: () => Promise<Result>): Promise<Result> {
    const key = `${kind}:${randomUUID()}`;
    const entry = await open(key, kind, intent).catch(failures.instead("open", null));
    if (!entry) {
      const result = await work();
      finished.add(key);
      return result;
    }
    const heartbeat = execution.startHeartbeat(entry);
    try {
      const result = await work();
      await store.markTerminal(entry, "done").catch((error: unknown) => {
        finished.add(key);
        failures.note("markTerminal", error);
      });
      return result;
    } catch (error: unknown) {
      await store.releaseAfterFailure(entry, error).catch(failures.instead("releaseAfterFailure", undefined));
      throw error;
    } finally {
      heartbeat.stop();
    }
  };
}

export function createUnfinishedCommandSettlement(deps: UnfinishedCommandsDeps, executors: Readonly<Record<string, OperationExecutor>>): () => Promise<RecoverPendingResult> {
  const executorTable = new Map(Object.entries(executors));
  const finished = finishedIn(deps.OperationJournalModel);
  const unlessFinished = (execute: OperationExecutor): OperationExecutor => async (payload, operationId) => {
    if (!finished.delete(operationId)) await execute(payload, operationId);
  };
  const recovery = createOperationRecovery({
    ...createIntentJournal(deps),
    maxAttempts: MAX_ATTEMPTS,
    executorFor: kind => {
      const execute = executorTable.get(kind);
      return execute && unlessFinished(execute);
    }
  });
  return () => recovery.recoverPending({ olderThanMs: SETTLE_AFTER_MS, limit: SETTLE_LIMIT });
}
