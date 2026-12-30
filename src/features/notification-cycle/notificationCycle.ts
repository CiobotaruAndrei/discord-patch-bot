"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import { cronContextFor, type NotificationKind } from "../../shared/notificationKinds.js";
import { claimIntoBatch, type ClaimOutcome, type TransientFailurePolicy } from "./notificationClaimBatch.js";
import { sendEmbedBatch } from "./notificationBatchExecutor.js";
import { rollbackOrReport, type ReportRollbackFailure } from "../notification-delivery/rollbackReporter.js";
import type { NotificationEmbed } from "../guild-config/notificationSettingsTypes.js";
import type { OutboundChannel } from "../notification-delivery/outboundChannel.js";

export interface NotificationCycleEnvironment {
  logger: LoggerFunction;
  transientErrorMessage: (err: unknown) => string;
  reportRollbackFailure?: ReportRollbackFailure;
  maxEmbedsPerMessage: number;
}

interface CycleItemIdentity {
  itemId: string;
  describe: string;
}

interface GuildNotificationCycle<Candidate> {
  kind: NotificationKind;
  guildId: string;
  channel: OutboundChannel;
  limit: number;
  candidates?: readonly Candidate[];
  pull?: () => Candidate | null;
  identify: (candidate: Candidate) => CycleItemIdentity;
  claim: (candidate: Candidate) => Promise<ClaimOutcome>;
  buildEmbed: (candidate: Candidate) => NotificationEmbed | Promise<NotificationEmbed>;
  buildComponents?: (candidates: readonly Candidate[]) => readonly object[];
  releaseClaim: (candidate: Candidate) => Promise<unknown>;
  onClaimFailure?: (candidate: Candidate, err: unknown) => void | Promise<void>;
  onSendFailure?: (failed: readonly Candidate[], err: unknown) => void;
  transientPolicy?: TransientFailurePolicy;
  messageTemplate?: string | null;
  roleId?: string | null;
  persist?: (outcome: CycleOutcome<Candidate>) => Promise<void>;
}

export interface CycleOutcome<Candidate> {
  claimed: number;
  unclaimed: Candidate[];
}

export async function runGuildNotificationCycle<Candidate>(
  environment: NotificationCycleEnvironment,
  cycle: GuildNotificationCycle<Candidate>
): Promise<CycleOutcome<Candidate>> {
  const { logger, transientErrorMessage, reportRollbackFailure } = environment;
  const context = cronContextFor(cycle.kind);
  const { guildId, channel } = cycle;

  function contextOf(candidate: Candidate) {
    return { guildId, kind: cycle.kind, itemId: cycle.identify(candidate).itemId };
  }

  function release(candidate: Candidate): Promise<void> {
    return rollbackOrReport(() => cycle.releaseClaim(candidate), logger, contextOf(candidate), reportRollbackFailure);
  }

  type Entry = { candidate: Candidate; embed: NotificationEmbed };

  const claimed = await claimIntoBatch<Candidate, Entry>({
    candidates: cycle.candidates,
    pull: cycle.pull,
    limit: cycle.limit,
    context,
    logger,
    claim: cycle.claim,
    prepare: async candidate => ({ candidate, embed: await cycle.buildEmbed(candidate) }),
    rollback: release,
    describe: candidate => cycle.identify(candidate).describe,
    onTransientError: cycle.onClaimFailure,
    transientPolicy: cycle.transientPolicy,
    errorMessage: transientErrorMessage
  });

  if (claimed.batch.length) {
    await sendEmbedBatch<Entry>({
      channel,
      batch: claimed.batch,
      embedOf: entry => entry.embed,
      componentsOf: entries => cycle.buildComponents?.(entries.map(entry => entry.candidate)) ?? [],
      messageTemplate: cycle.messageTemplate,
      roleId: cycle.roleId,
      maxEmbedsPerMessage: environment.maxEmbedsPerMessage,
      rollbackEntry: entry => cycle.releaseClaim(entry.candidate),
      rollbackFailureContext: entry => contextOf(entry.candidate),
      reportRollbackFailure,
      logger,
      onFailure: (failed, err) => {
        cycle.onSendFailure?.(failed.map(entry => entry.candidate), err);
        logger("WARN", context, `Nu am putut trimite notificarile ${cycle.kind} pentru guild ${guildId}`, transientErrorMessage(err));
      }
    });
  }

  const outcome: CycleOutcome<Candidate> = {
    claimed: claimed.batch.length,
    unclaimed: claimed.remaining
  };
  if (cycle.persist) await cycle.persist(outcome);
  return outcome;
}
