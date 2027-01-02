"use strict";

import { paginateTextLines } from "../../shared/textPagination.js";
import { createFailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { tr } from "../../shared/language/botLanguage.js";

export type ScheduledAuditBatch = { cancel: () => void };

export type AuditBatchScheduler = (task: () => Promise<void>, delayMs: number) => ScheduledAuditBatch;

export type AuditBatchPage = { lines: readonly string[]; visibleCount: number; hasMore: boolean };

export type AuditBatchStop = "no-follow-up" | "expired" | "failed";

export type AuditBatchDeliveryDeps = {
  header: string;
  batchSize: number;
  maxBatches: number;
  intervalMs: number;
  fetchPage: (offset: number, size: number) => Promise<AuditBatchPage>;
  sendInitial: (content: string) => Promise<unknown>;
  sendFollowUp: ((content: string) => Promise<unknown>) | null;
  schedule: AuditBatchScheduler;
  onStopped: (reason: AuditBatchStop, batchNumber: number, error?: unknown) => void;
  onCompleted: () => void;
};

export type AuditBatchDelivery = { cancel: () => boolean; isActive: () => boolean };

export function batchStatusLine(
  batchNumber: number,
  visibleCount: number,
  hasMore: boolean,
  reachedBudget: boolean,
  deliveredCount: number
): string {
  if (reachedBudget) {
    return tr`Livrare oprita dupa ${deliveredCount} intrari: intervalul depaseste fereastra sigura a tokenului Discord. Alege un interval mai mic.`;
  }
  return hasMore
    ? tr`Lot ${batchNumber}: ${visibleCount} intrari. Urmatorul lot va fi trimis automat.`
    : tr`Livrare finalizata: lot ${batchNumber}, ${visibleCount} intrari.`;
}

export function createAuditBatchScheduler(logger: LoggerFunction): AuditBatchScheduler {
  const failures = createFailureLog(logger, "AUDIT_LOG_BATCH");
  return (task, delayMs) => {
    const timer = setTimeout(() => { task().catch(failures.instead("deliver", undefined)); }, delayMs);
    timer.unref?.();
    return { cancel: () => clearTimeout(timer) };
  };
}

export async function deliverAuditBatches(
  deps: AuditBatchDeliveryDeps,
  initialOffset: number
): Promise<AuditBatchDelivery> {
  let pending: ScheduledAuditBatch | null = null;

  function cancel(): boolean {
    if (!pending) return false;
    pending.cancel();
    pending = null;
    return true;
  }

  async function deliver(batchNumber: number, offset: number, initial: boolean): Promise<void> {
    const page = await deps.fetchPage(offset, deps.batchSize);
    const reachedBudget = page.hasMore && batchNumber >= deps.maxBatches;
    const status = batchStatusLine(batchNumber, page.visibleCount, page.hasMore, reachedBudget, offset - initialOffset + page.visibleCount);
    const messages = paginateTextLines([deps.header, status, ...page.lines]);
    const [first = "", ...rest] = messages;
    if (initial) await deps.sendInitial(first);
    const followUps = initial ? rest : messages;
    if (followUps.length && !deps.sendFollowUp) {
      deps.onStopped("no-follow-up", batchNumber);
      return;
    }
    try {
      for (const message of followUps) await deps.sendFollowUp?.(message);
    } catch (error: unknown) {
      deps.onStopped("expired", batchNumber, error);
      return;
    }

    if (!page.hasMore || reachedBudget) {
      pending = null;
      deps.onCompleted();
      return;
    }

    pending = deps.schedule(async () => {
      pending = null;
      try {
        await deliver(batchNumber + 1, offset + deps.batchSize, false);
      } catch (error: unknown) {
        deps.onStopped("failed", batchNumber + 1, error);
      }
    }, deps.intervalMs);
  }

  await deliver(1, initialOffset, true);
  return { cancel, isActive: () => pending !== null };
}
