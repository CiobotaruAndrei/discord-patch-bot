"use strict";

import type {
  DrainOutboxOptions,
  DrainOutboxResult,
  EnqueueOutboxJobInput,
  EnqueueOutcome,
  OutboxJob,
  OutboxLeaseToken,
  OutboxRuntime,
  OutboxRuntimeDeps
} from "../notification-delivery/outboxTypes.js";
import { isDeliverableOutboxPayload } from "../notification-delivery/outboxTypes.js";
import { dateNow } from "../../shared/clock.js";
import { jsonRecord } from "../../shared/unknownValues.js";
import { applyDedupeMarker, dedupeKeyFor, messageHasDedupeMarker, outboxDedupeMarker } from "./outboxDedupe.js";
import { drainChannelLanes } from "./outboxChannelLanes.js";
import { createOutboxRepository } from "./outboxRepository.js";
import { backoffWithJitter, createOutboxStateMachine } from "./outboxStateMachine.js";
import { planNotificationFailure } from "../dead-letters/notificationFailurePolicy.js";
import { createOutboxDeliveryFinalizer } from "./outboxDeliveryFinalizer.js";
import { describeValue } from "../../shared/plainValues.js";
import { errorMessage } from "../../shared/errors.js";

export type {
  DeliverResult,
  OutboxJob,
  OutboxRuntimeDeps
} from "../notification-delivery/outboxTypes.js";

const DEFAULT_LEASE_MS = 60_000;

export function createOutboxRuntime({ NotificationOutboxModel, NotificationOutboxSentModel, withMongoRetry, logger }: OutboxRuntimeDeps): OutboxRuntime {
  const repository = createOutboxRepository({ NotificationOutboxModel, NotificationOutboxSentModel, withMongoRetry, logger });
  const deliveredUnconfirmed = new Set<string>();

  async function enqueueOutbox(job: EnqueueOutboxJobInput): Promise<EnqueueOutcome> {
    if (!isDeliverableOutboxPayload(job.payload)) {
      logger("WARN", "OUTBOX", `Refuz enqueue pentru guild ${job.guildId} (${job.kind}): payload-ul nu e un obiect de mesaj livrabil`);
      throw new Error(`Payload outbox nelivrabil pentru ${job.kind} (guild ${job.guildId}); jobul a fost refuzat la enqueue`);
    }
    const storedJob = { ...job, payload: jsonRecord(JSON.stringify(job.payload)) };
    const dedupeKey = dedupeKeyFor(storedJob);
    if (await repository.alreadySent(dedupeKey)) return "already-sent";
    return repository.insertJob(storedJob, dedupeKey, dateNow());
  }

  async function drainOutbox(options: DrainOutboxOptions): Promise<DrainOutboxResult> {
    const nowFn = (): Date => options.now || dateNow();
    const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
    const workerId = options.workerId ?? "outbox-worker";

    let sent = 0;
    let deadLettered = 0;
    let retried = 0;
    let deliveryMsTotal = 0;
    let recoveryDuplicates = 0;
    let recoveryFetches = 0;
    let recoveryFailures = 0;
    let recoveryMarkerMissing = 0;
    let markSentFailures = 0;
    let deliverErrors = 0;
    let expired = 0;
    let deleteFailures = 0;
    let deadLetterFailures = 0;
    let droppedUnsubscribed = 0;
    let leaseLost = 0;
    let resumedFinalizations = 0;
    const maxAgeMs = options.maxAgeMs ?? 0;

    const finalizeJob = async (lease: OutboxLeaseToken, status: "delivered" | "dead-lettered" | "dropped"): Promise<boolean> => {
      try {
        const modified = await repository.finalizeJob(lease, status, nowFn());
        if (modified === 0) {
          leaseLost++;
          logger("WARN", "OUTBOX",
            `Lease pierdut pentru jobul ${describeValue(lease._id)} inainte de finalizare (status ${status}); alt worker detine acum jobul, nu suprascriu starea lui`);
          return false;
        }
        return true;
      } catch (err) {
        deleteFailures++;
        logger("WARN", "OUTBOX",
          `Finalizarea jobului ${describeValue(lease._id)} (status ${status}) a esuat dupa procesare (ramane in coada, va fi dedus/reluat la urmatorul ciclu)`,
          errorMessage(err));
        return false;
      }
    };

    const recordDeadLetterOrKeep = async (job: OutboxJob, reason: string): Promise<boolean> => {
      const recorded = await options.recordDeadLetter(job, reason).then(() => true).catch(() => false);
      if (!recorded) {
        deadLetterFailures++;
        logger("WARN", "OUTBOX",
          `Audit-ul dead-letter (${reason}) pentru jobul ${describeValue(job._id)} a esuat; NU sterg jobul (ramane in coada, reluat la urmatorul ciclu) ca sa nu pierd urma mesajului nelivrat`);
      }
      return recorded;
    };

    const recordDeadLetterBeforeDelete = async (job: OutboxJob, reason: string): Promise<void> => {
      const recorded = await options.recordDeadLetter(job, reason).then(() => true).catch(() => false);
      if (!recorded) {
        deadLetterFailures++;
        logger("WARN", "OUTBOX",
          `Audit-ul dead-letter (${reason}) pentru jobul ${describeValue(job._id)} a esuat; jobul a fost totusi sters fiindca mesajul era deja livrat (risc de dedupe degradat fara audit) - verifica disponibilitatea Mongo`);
      }
    };

    const retryOrDeadLetter = async (job: OutboxJob, reason: string, cause: "permanent" | "rejected" | "outage"): Promise<void> => {
      const verdict = planNotificationFailure(job.attempts, cause === "outage" ? Number.POSITIVE_INFINITY : options.maxAttempts, cause === "permanent");
      if (verdict.action === "dead-letter") {
        if (!(await recordDeadLetterOrKeep(job, verdict.cause === "permanent" ? reason : "max-attempts"))) return;
        if (await finalizeJob(job, "dead-lettered")) deadLettered++;
        return;
      }
      const rescheduled = await repository.scheduleRetry(job, verdict.attempts, new Date(nowFn().getTime() + backoffWithJitter(options.backoffMs, verdict.attempts)));
      if (rescheduled === 0) {
        leaseLost++;
        logger("WARN", "OUTBOX",
          `Lease pierdut pentru jobul ${describeValue(job._id)} inainte de reprogramare; alt worker detine acum jobul, nu suprascriu starea lui`);
        return;
      }
      retried++;
    };

    const stateMachine = createOutboxStateMachine({
      alreadySent: repository.alreadySent,
      isStillSubscribed: options.isStillSubscribed,
      maxAgeMs,
      now: nowFn,
      logger
    });

    const finalizer = createOutboxDeliveryFinalizer({
      deliver: options.deliver,
      markSent: repository.markSent,
      recordDeadLetterBeforeDelete,
      markDeliveryAccepted: async (lease: OutboxLeaseToken) => {
        try {
          return (await repository.markDeliveryAccepted(lease, nowFn())) > 0;
        } catch (err) {
          deliveredUnconfirmed.add(describeValue(lease._id));
          logger("WARN", "OUTBOX", `Nu am putut persista confirmarea livrarii Discord pentru jobul ${describeValue(lease._id)}; opresc drain-ul ca sa reduc riscul de duplicare`, errorMessage(err));
          return false;
        }
      },
      finalizeDelivered: async (lease: OutboxLeaseToken) => {
        try {
          const modified = await repository.finalizeJob(lease, "delivered", nowFn());
          if (modified === 0) {
            leaseLost++;
            logger("WARN", "OUTBOX",
              `Lease pierdut pentru jobul livrat ${describeValue(lease._id)} inainte de finalizare; alt worker detine acum jobul, mesajul a fost livrat extern si opresc drain-ul`);
            return "lease-lost";
          }
          return "finalized";
        } catch (err) {
          deleteFailures++;
          logger("WARN", "OUTBOX",
            `Finalizarea jobului livrat ${describeValue(lease._id)} a esuat (ramane in coada, va fi re-finalizat la urmatorul ciclu); NU opresc drain-ul`,
            errorMessage(err));
          return "delete-failed";
        }
      },
      saveFollowUp: async job => {
        try {
          await options.onDelivered?.(job);
          return true;
        } catch (err) {
          logger("WARN", "OUTBOX", `Urmarile livrarii jobului ${describeValue(job._id)} nu au putut fi salvate; jobul ramane in coada pana reusesc, fara alt mesaj`, errorMessage(err));
          return false;
        }
      },
      logger
    });

    const processClaimedJob = async (job: OutboxJob): Promise<"continue" | "stop"> => {
      if (job.deliveryAcceptedAt || deliveredUnconfirmed.delete(describeValue(job._id))) {
        const outcome = await finalizer.finalizeDeliveredJob(job, { ok: true });
        resumedFinalizations++;
        if (outcome.markSentFailed) markSentFailures++;
        if (outcome.leaseLost) leaseLost++;
        return outcome.stopDrain ? "stop" : "continue";
      }

      const verdict = await stateMachine.validateClaimedJob(job);
      if (verdict.step === "drop-duplicate") {
        await finalizeJob(job, "dropped");
        return "continue";
      }
      if (verdict.step === "expire") {
        if (!(await recordDeadLetterOrKeep(job, "expired-near-ttl"))) return "continue";
        if (await finalizeJob(job, "dead-lettered")) expired++;
        return "continue";
      }
      if (verdict.step === "drop-unsubscribed") {
        if (await finalizeJob(job, "dropped")) droppedUnsubscribed++;
        return "continue";
      }
      if (verdict.step === "retry") {
        await retryOrDeadLetter(job, verdict.reason, "outage");
        return "continue";
      }
      if (verdict.step === "dead-letter") {
        await retryOrDeadLetter(job, verdict.reason, "permanent");
        return "continue";
      }

      const attempt = await finalizer.deliverClaimedJob(job);
      deliveryMsTotal += attempt.deliveryMs;
      if (attempt.threw) deliverErrors++;
      const result = attempt.result;
      if (result.ok) {
        const outcome = await finalizer.finalizeDeliveredJob(job, result);
        if (outcome.recoveryFetched) recoveryFetches++;
        if (outcome.recoveryDuplicate) recoveryDuplicates++;
        if (outcome.recoveryFailed) recoveryFailures++;
        if (outcome.recoveryMarkerMissing) recoveryMarkerMissing++;
        if (outcome.markSentFailed) markSentFailures++;
        if (outcome.leaseLost) leaseLost++;
        sent++;
        return outcome.stopDrain ? "stop" : "continue";
      }
      if (result.recoveryFailed) recoveryFailures++;
      await retryOrDeadLetter(job, "permanent", result.permanent ? "permanent" : result.rejected ? "rejected" : "outage");
      return "continue";
    };

    const processed = await drainChannelLanes<OutboxJob>({
      limit: options.limit,
      concurrency: options.channelConcurrency ?? 1,
      claim: busyChannelIds => repository.claimNextJob(nowFn(), leaseMs, workerId, busyChannelIds),
      process: processClaimedJob,
      shouldAbort: options.shouldAbort
    });

    if (maxAgeMs > 0) {
      const sweepNow = nowFn();
      const cutoff = new Date(sweepNow.getTime() - maxAgeMs);
      const staleJobs = await repository.findStaleJobs(cutoff, sweepNow, options.limit);
      for (const job of staleJobs) {
        if (!(await recordDeadLetterOrKeep(job, "expired-near-ttl"))) continue;
        let deletedCount: number;
        try {
          deletedCount = await repository.deleteStaleJobIfLeaseFree(job._id, sweepNow);
        } catch (err) {
          deleteFailures++;
          logger("WARN", "OUTBOX",
            `Stergerea (sweep TTL) jobului ${describeValue(job._id)} a esuat (ramane in coada pana se reia; audit-ul dead-letter e deja scris)`,
            errorMessage(err));
          continue;
        }
        if (deletedCount > 0) expired++;
      }
    }
    if (expired > 0) {
      logger("WARN", "OUTBOX", `Drain outbox: ${expired} job(uri) prea vechi mutate in dead-letter inainte de expirarea TTL (nelivrate dupa ${Math.round(maxAgeMs / 3600000)}h)`);
    }

    const queued = await repository.countQueued();
    const oldestAgeMs = await repository.oldestJobAgeMs(nowFn());
    const futureScheduled = await repository.futureScheduledCount(nowFn());

    if (sent || deadLettered || retried) {
      const errSuffix = deliverErrors > 0 ? `, ${deliverErrors} exceptii de livrare` : "";
      logger("INFO", "OUTBOX", `Drain outbox: ${sent} trimise, ${retried} reincercate, ${deadLettered} dead-letter, ${queued} ramase in coada${errSuffix}`);
    }
    if (deleteFailures > 0) {
      logger("WARN", "OUTBOX", `Drain outbox: ${deleteFailures} stergere(i) de job esuate (job-urile raman in coada si vor fi deduse/reluate)`);
    }
    if (deadLetterFailures > 0) {
      logger("WARN", "OUTBOX", `Drain outbox: ${deadLetterFailures} audit(uri) dead-letter esuate (job-urile terminale raman in coada pentru reluare; un job deja livrat e sters chiar fara audit - vezi log-urile WARN per job; verifica disponibilitatea Mongo)`);
    }
    if (leaseLost > 0) {
      logger("WARN", "OUTBOX", `Drain outbox: ${leaseLost} tranzitie(i) sarite fiindca lease-ul jobului expirase si fusese preluat de alt worker (compare-and-set a esuat, starea celuilalt worker e protejata)`);
    }
    return { sent, deadLettered, retried, expired, total: processed, queued, deliveryMsTotal, oldestJobAgeMs: oldestAgeMs, futureScheduledCount: futureScheduled, recoveryDuplicates, recoveryFetches, recoveryFailures, recoveryMarkerMissing, markSentFailures, deleteFailures, deadLetterFailures, droppedUnsubscribed, leaseLost, resumedFinalizations };
  }

  return { enqueueOutbox, queuedAnnouncements: repository.queuedAnnouncements, drainOutbox };
}

export { applyDedupeMarker, isDeliverableOutboxPayload, messageHasDedupeMarker, outboxDedupeMarker };
