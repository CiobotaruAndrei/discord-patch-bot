"use strict";

import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { DeliverResult, OutboxJob, OutboxLeaseToken } from "../notification-delivery/outboxTypes.js";
import { describeValue } from "../../shared/plainValues.js";
import { errorMessage } from "../../shared/errors.js";

interface OutboxDeliveryFinalizerDeps {
  deliver: (job: OutboxJob) => Promise<DeliverResult>;
  markSent: (dedupeKey: string | undefined) => Promise<boolean>;
  recordDeadLetterBeforeDelete: (job: OutboxJob, reason: string) => Promise<void>;
  markDeliveryAccepted: (lease: OutboxLeaseToken) => Promise<boolean>;
  saveFollowUp: (job: OutboxJob) => Promise<boolean>;
  finalizeDelivered: (lease: OutboxLeaseToken) => Promise<FinalizeDeliveredResult>;
  logger: LoggerFunction;
}

type FinalizeDeliveredResult = "finalized" | "lease-lost" | "delete-failed";

export interface DeliveryAttemptOutcome {
  result: DeliverResult;
  deliveryMs: number;
  threw: boolean;
}

export interface FinalizeOutcome {
  stopDrain: boolean;
  markSentFailed: boolean;
  recoveryFetched: boolean;
  recoveryDuplicate: boolean;
  recoveryFailed: boolean;
  recoveryMarkerMissing: boolean;
  leaseLost: boolean;
}

export function createOutboxDeliveryFinalizer({ deliver, markSent, recordDeadLetterBeforeDelete, markDeliveryAccepted, saveFollowUp, finalizeDelivered, logger }: OutboxDeliveryFinalizerDeps) {
  async function deliverClaimedJob(job: OutboxJob): Promise<DeliveryAttemptOutcome> {
    const startedAt = timeNow();
    let result: DeliverResult;
    let threw = false;
    try {
      result = await deliver(job);
    } catch (err) {
      logger("WARN", "OUTBOX",
        `Livrarea jobului ${describeValue(job._id)} a aruncat o exceptie (tratata ca esec tranzitoriu)`,
        errorMessage(err));
      threw = true;
      result = { ok: false, permanent: false };
    }
    return { result, deliveryMs: Math.max(0, timeNow() - startedAt), threw };
  }

  async function finalizeDeliveredJob(job: OutboxJob, result: Extract<DeliverResult, { ok: true }>): Promise<FinalizeOutcome> {
    if (!job.deliveryAcceptedAt && !(await markDeliveryAccepted(job))) {
      return {
        stopDrain: true,
        markSentFailed: false,
        recoveryFetched: result.recoveryFetched === true,
        recoveryDuplicate: result.recoveryDuplicate === true,
        recoveryFailed: result.recoveryFailed === true,
        recoveryMarkerMissing: result.recoveryMarkerMissing === true,
        leaseLost: true
      };
    }
    const markSentFailed = job.dedupeKey ? !(await markSent(job.dedupeKey)) : false;
    if (markSentFailed) {
      await recordDeadLetterBeforeDelete(job, "delivered-marksent-failed");
    }
    const leaseLostAtFinalize = await saveFollowUp(job) && await finalizeDelivered(job) === "lease-lost";
    return {
      stopDrain: markSentFailed || leaseLostAtFinalize,
      markSentFailed,
      recoveryFetched: result.recoveryFetched === true,
      recoveryDuplicate: result.recoveryDuplicate === true,
      recoveryFailed: result.recoveryFailed === true,
      recoveryMarkerMissing: result.recoveryMarkerMissing === true,
      leaseLost: false
    };
  }

  return { deliverClaimedJob, finalizeDeliveredJob };
}
