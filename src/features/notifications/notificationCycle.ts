"use strict";

import { errorCode } from "../../shared/errors.js";
import { cronContextFor, type NotificationKind } from "../../shared/notificationKinds.js";
import { claimIntoBatch, type ClaimOutcome, type TransientFailurePolicy } from "./notificationClaimBatch.js";
import { sendEmbedBatch } from "./notificationBatchExecutor.js";
import { rollbackOrReport, type ReportRollbackFailure } from "../notification-delivery/rollbackReporter.js";
import type { NotificationEmbed } from "../guild-config/notificationSettingsTypes.js";
import type { OutboundChannel } from "../notification-delivery/outboundChannel.js";
import { tr } from "../../shared/language/botLanguage.js";

type Logger = (level: string, context: string, message: string, meta?: unknown) => void;

export interface NotificationCycleEnvironment {
  logger: Logger;
  isPermanentDiscordError: (err: unknown) => boolean;
  transientErrorMessage: (err: unknown) => string;
  sleepIfPositive: (ms: number) => Promise<void>;
  reportRollbackFailure?: ReportRollbackFailure;
  maxEmbedsPerMessage: number;
  sendDelayMs: number;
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
  disableChannel?: (reason: string) => Promise<unknown>;
  claimFailureIsPermanent?: (err: unknown) => boolean;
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
  channelDisabled: boolean;
}

export async function runGuildNotificationCycle<Candidate>(
  environment: NotificationCycleEnvironment,
  cycle: GuildNotificationCycle<Candidate>
): Promise<CycleOutcome<Candidate>> {
  const { logger, isPermanentDiscordError, transientErrorMessage, reportRollbackFailure } = environment;
  const context = cronContextFor(cycle.kind);
  const { guildId, channel } = cycle;
  let channelDisabled = false;

  function contextOf(candidate: Candidate) {
    return { guildId, kind: cycle.kind, itemId: cycle.identify(candidate).itemId };
  }

  function release(candidate: Candidate): Promise<void> {
    return rollbackOrReport(() => cycle.releaseClaim(candidate), logger, contextOf(candidate), reportRollbackFailure);
  }

  async function disableChannel(reason: string): Promise<void> {
    channelDisabled = true;
    if (cycle.disableChannel) await cycle.disableChannel(reason).catch(() => null);
    logger("WARN", context, `Notificarile ${cycle.kind} sunt oprite pentru guild ${guildId} - cod permanent de la Discord`, reason);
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
    isPermanentError: cycle.claimFailureIsPermanent ?? isPermanentDiscordError,
    onPermanentError: err => disableChannel(tr`Discord cod ${errorCode(err)}: ${transientErrorMessage(err)}`),
    onTransientError: cycle.onClaimFailure,
    transientPolicy: cycle.transientPolicy,
    errorMessage: transientErrorMessage
  });

  if (claimed.stopped) {
    for (const entry of claimed.batch) await release(entry.candidate);
  } else if (claimed.batch.length) {
    await sendEmbedBatch<Entry>({
      channel,
      batch: claimed.batch,
      embedOf: entry => entry.embed,
      componentsOf: entries => cycle.buildComponents?.(entries.map(entry => entry.candidate)) ?? [],
      messageTemplate: cycle.messageTemplate,
      roleId: cycle.roleId,
      maxEmbedsPerMessage: environment.maxEmbedsPerMessage,
      sendDelayMs: environment.sendDelayMs,
      sleepIfPositive: environment.sleepIfPositive,
      isPermanentDiscordError,
      transientErrorMessage,
      rollbackEntry: entry => cycle.releaseClaim(entry.candidate),
      rollbackFailureContext: entry => contextOf(entry.candidate),
      reportRollbackFailure,
      logger,
      onPermanentError: disableChannel,
      onTransientFailure: (failed, err) => {
        cycle.onSendFailure?.(failed.map(entry => entry.candidate), err);
        logger("WARN", context, `Nu am putut trimite notificarile ${cycle.kind} pentru guild ${guildId}`, transientErrorMessage(err));
      }
    });
  }

  const outcome: CycleOutcome<Candidate> = {
    claimed: claimed.stopped ? 0 : claimed.batch.length,
    unclaimed: claimed.remaining,
    channelDisabled
  };
  if (cycle.persist) await cycle.persist(outcome);
  return outcome;
}
