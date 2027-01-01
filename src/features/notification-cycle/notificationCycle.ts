"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import { cronContextFor, type NotificationKind } from "../../shared/notificationKinds.js";
import { collectNotificationBatch, type TransientFailurePolicy } from "./notificationBatch.js";
import { sendEmbedBatch } from "./notificationBatchExecutor.js";
import type { NotificationEmbed } from "../guild-config/notificationSettingsTypes.js";
import type { OutboundChannel } from "../notification-delivery/outboundChannel.js";

export interface NotificationCycleEnvironment {
  logger: LoggerFunction;
  transientErrorMessage: (err: unknown) => string;
  maxEmbedsPerMessage: number;
}

interface GuildNotificationCycle<Candidate> {
  kind: NotificationKind;
  guildId: string;
  channel: OutboundChannel;
  limit: number;
  candidates?: readonly Candidate[];
  pull?: () => Candidate | null;
  describe: (candidate: Candidate) => string;
  announces: (candidate: Candidate) => readonly string[];
  canAnnounce: (candidate: Candidate) => Promise<boolean>;
  markSeen: (candidates: readonly Candidate[]) => Promise<unknown>;
  buildEmbed: (candidate: Candidate) => NotificationEmbed | Promise<NotificationEmbed>;
  buildComponents?: (candidates: readonly Candidate[]) => readonly object[];
  onPrepareFailure?: (candidate: Candidate, err: unknown) => void | Promise<void>;
  onSendFailure?: (failed: readonly Candidate[], err: unknown) => void;
  transientPolicy?: TransientFailurePolicy;
  messageTemplate?: string | null | undefined;
  roleId?: string | null | undefined;
  persist?: (outcome: CycleOutcome<Candidate>) => Promise<void>;
}

interface CycleOutcome<Candidate> {
  untouched: Candidate[];
}

export async function runGuildNotificationCycle<Candidate>(
  environment: NotificationCycleEnvironment,
  cycle: GuildNotificationCycle<Candidate>
): Promise<void> {
  const { logger, transientErrorMessage } = environment;
  const context = cronContextFor(cycle.kind);
  const { guildId, channel } = cycle;

  type Entry = { candidate: Candidate; embed: NotificationEmbed };
  const taken = new Set<string>();

  async function admit(candidate: Candidate): Promise<boolean> {
    if (!await cycle.canAnnounce(candidate)) return false;
    const announces = cycle.announces(candidate);
    if (announces.some(announcement => taken.has(announcement))) return false;
    if ((await channel.alreadyQueued(announces)).size > 0) {
      await cycle.markSeen([candidate]);
      return false;
    }
    return true;
  }

  async function prepare(candidate: Candidate): Promise<Entry> {
    const embed = await cycle.buildEmbed(candidate);
    for (const announcement of cycle.announces(candidate)) taken.add(announcement);
    return { candidate, embed };
  }

  async function rememberQueued(candidates: readonly Candidate[]): Promise<void> {
    try {
      await cycle.markSeen(candidates);
    } catch (err: unknown) {
      logger("WARN", context, `Notificarile ${cycle.kind} pentru guild ${guildId} sunt in coada, dar marcajul lor nu s-a salvat; se completeaza la verificarea urmatoare`, transientErrorMessage(err));
    }
  }

  const { batch, remaining } = await collectNotificationBatch<Candidate, Entry>({
    candidates: cycle.candidates,
    pull: cycle.pull,
    limit: cycle.limit,
    context,
    logger,
    admit,
    prepare,
    describe: cycle.describe,
    onTransientError: cycle.onPrepareFailure,
    transientPolicy: cycle.transientPolicy,
    errorMessage: transientErrorMessage
  });

  if (batch.length) {
    await sendEmbedBatch<Entry>({
      channel,
      batch,
      embedOf: entry => entry.embed,
      componentsOf: entries => cycle.buildComponents?.(entries.map(entry => entry.candidate)) ?? [],
      messageTemplate: cycle.messageTemplate,
      roleId: cycle.roleId,
      maxEmbedsPerMessage: environment.maxEmbedsPerMessage,
      announcesOf: entry => cycle.announces(entry.candidate),
      onQueued: entries => rememberQueued(entries.map(entry => entry.candidate)),
      onFailure: (failed, err) => {
        cycle.onSendFailure?.(failed.map(entry => entry.candidate), err);
        logger("WARN", context, `Nu am putut trimite notificarile ${cycle.kind} pentru guild ${guildId}`, transientErrorMessage(err));
      }
    });
  }

  if (cycle.persist) await cycle.persist({ untouched: remaining });
}
