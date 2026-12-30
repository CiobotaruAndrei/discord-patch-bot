"use strict";

import { createFailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { errorMessage } from "../../shared/errors.js";
import { createAdProtectionRepository } from "./adProtectionRepository.js";
import { hashAttachment } from "./adAttachmentHash.js";
import { lookupApproval } from "../moderation-guard/approvalLookup.js";
import type { FetchAttachmentBytes } from "./adAttachmentHash.js";
import { adFingerprint, describeStrike, detectAd } from "./adRequestTypes.js";

import type { AdAttemptModelLike, AdRequestModelLike } from "./adProtectionRepository.js";
import type { StrikeOutcome } from "./adRequestTypes.js";
import { tr } from "../../shared/language/botLanguage.js";

export interface AdMessage {
  guildId: string;
  authorId: string;
  authorTag: string;
  channelId: string | null;
  content: string;
  attachmentUrl: string | null;
  attachmentName: string | null;
  attachmentSize: number | null;
  attachmentCount: number;
  deleteMessage: () => Promise<unknown>;
}

interface AdProtectionRuntimeDeps {
  fetchAttachmentBytes?: FetchAttachmentBytes;
  AdRequestModel: AdRequestModelLike;
  AdAttemptModel: AdAttemptModelLike;
  readGuildSettings: (guildId: string) => Promise<{ adAlertChannelId?: string | null; adProtectionEnabled?: boolean } | null>;
  readOwnerId: (guildId: string) => string | null;
  isRaidConfirmed?: (guildId: string) => Promise<boolean>;
  issueWarn: (guildId: string, userId: string, username: string, reason: string) => Promise<{ count: number; limit: number; autoBan: "applied" | "failed" | "not-reached" } | null>;
  publish: (guildId: string, body: string) => Promise<unknown>;
  logger?: LoggerFunction;
  now?: () => number;
}

export type AdOutcome =
  | { kind: "protection-off" }
  | { kind: "raid-active" }
  | { kind: "not-an-ad" }
  | { kind: "allowed-owner" }
  | { kind: "allowed-approval"; requestId: string }
  | { kind: "approval-unreadable"; deleteFailed: boolean }
  | { kind: "attempt-unconfirmed"; deleteFailed: boolean }
  | { kind: "deleted"; outcome: StrikeOutcome; warned: boolean; deleteFailed: boolean };

export function createAdProtectionRuntime(deps: AdProtectionRuntimeDeps) {
  const failures = createFailureLog(deps.logger, "AD_PROTECTION");
  const repository = createAdProtectionRepository(deps.AdRequestModel, deps.AdAttemptModel);
  const now = deps.now ?? timeNow;

  async function handleMessage(message: AdMessage): Promise<AdOutcome> {
    if (!message.authorId) return { kind: "not-an-ad" };

    const detection = detectAd(message.content, message.attachmentCount);
    if (!detection.isAd) return { kind: "not-an-ad" };

    const settings = await deps.readGuildSettings(message.guildId).catch((error: unknown) => {
      deps.logger?.("WARN", "AD_PROTECTION", "Setarile serverului nu au putut fi citite; mesajul nu a fost verificat", {
        guildId: message.guildId,
        error: errorMessage(error)
      });
      return null;
    });
    if (settings?.adProtectionEnabled !== true) return { kind: "protection-off" };

    if (deps.isRaidConfirmed && await deps.isRaidConfirmed(message.guildId).catch(failures.instead("isRaidConfirmed", false, message.guildId))) {
      return { kind: "raid-active" };
    }

    if (deps.readOwnerId(message.guildId) === message.authorId) return { kind: "allowed-owner" };

    const attachment = message.attachmentUrl || message.attachmentName || message.attachmentSize
      ? {
        name: message.attachmentName,
        size: message.attachmentSize,
        hash: deps.fetchAttachmentBytes && message.attachmentCount <= 1
          ? await hashAttachment({ url: message.attachmentUrl, size: message.attachmentSize }, deps.fetchAttachmentBytes, failures)
          : null
      }
      : null;
    const fingerprint = adFingerprint(message.content, attachment);
    const lookup = await lookupApproval(() => repository
      .consumeApproval(message.guildId, message.authorId, fingerprint, new Date(now())), failures.instead("consumeApproval", null, message.guildId));
    if (lookup.approval) return { kind: "allowed-approval", requestId: lookup.approval._id };

    let deleteFailed = false;
    await message.deleteMessage().catch(error => {
      deleteFailed = true;
      deps.logger?.("WARN", "AD_PROTECTION", "Reclama nu a putut fi stearsa", {
        guildId: message.guildId,
        authorId: message.authorId,
        error: errorMessage(error)
      });
    });

    const removal = deleteFailed ? tr`trebuia sters` : tr`a fost sters`;
    const suffix = deleteFailed ? tr` Verificare manuala necesara: mesajul e inca pe server.` : "";
    if (!lookup.readable) {
      await deps
        .publish(
          message.guildId,
          tr`<@${message.authorId}> — Aprobarea reclamei nu a putut fi verificata, asa ca mesajul ${removal}, `
            + tr`dar tentativa nu se numara. Daca reclama este aprobata, poate fi trimisa din nou. Motiv: ${detection.reasons.join("; ")}.${suffix}`
        )
        .catch(failures.instead("publish", undefined, message.guildId));
      return { kind: "approval-unreadable", deleteFailed };
    }

    const attemptedAt = new Date(now());
    const outcome = await repository.recordAttempt(
      message.guildId,
      message.authorId,
      message.channelId,
      detection.reasons.join("; "),
      attemptedAt,
      !deleteFailed
    ).catch((error: unknown) => {
      deps.logger?.("ERROR", "AD_PROTECTION", "Numararea tentativei de reclama nu a fost confirmata", {
        guildId: message.guildId,
        authorId: message.authorId,
        error: errorMessage(error)
      });
      return null;
    });
    if (!outcome) {
      await deps
        .publish(
          message.guildId,
          tr`<@${message.authorId}> — Mesajul ${removal} pentru reclama neautorizata, dar baza de date nu a confirmat numararea tentativei. Motiv: ${detection.reasons.join("; ")}.${suffix}`
        )
        .catch(failures.instead("publish", undefined, message.guildId));
      return { kind: "attempt-unconfirmed", deleteFailed };
    }

    let warned = false;
    let banNote = "";
    if (outcome.kind === "warn-issued") {
      const result = await deps
        .issueWarn(message.guildId, message.authorId, message.authorTag, tr`Reclame neautorizate: 3 tentative`)
        .catch(failures.instead("issueWarn", null, message.guildId));
      warned = result !== null;
      if (result?.autoBan === "failed") {
        deps.logger?.("ERROR", "AD_PROTECTION", "Banul automat la limita de warn-uri a esuat", {
          guildId: message.guildId,
          authorId: message.authorId,
          limit: result.limit
        });
      }
      if (result?.autoBan === "applied") banNote = tr` Limita de ${result.limit} warn-uri a fost atinsa: ban automat aplicat.`;
      if (result?.autoBan === "failed") banNote = tr` Limita de ${result.limit} warn-uri a fost atinsa, dar banul automat NU a putut fi aplicat; verificare manuala necesara.`;
      if (!warned) {
        await repository.markWarnFailed(message.guildId, message.authorId, attemptedAt).catch(failures.instead("repository.markWarnFailed", false, message.guildId));
        deps.logger?.("ERROR", "AD_PROTECTION", "Warn-ul automat nu a putut fi emis", {
          guildId: message.guildId,
          authorId: message.authorId
        });
      }
    }

    const warnNote = outcome.kind === "warn-issued" && !warned
      ? tr` Warn-ul automat NU a putut fi emis; verificare manuala necesara.`
      : banNote;
    await deps
      .publish(
        message.guildId,
        tr`<@${message.authorId}> — ${describeStrike(outcome, !deleteFailed, warned)} Motiv: ${detection.reasons.join("; ")}.${suffix}${warnNote}`
      )
      .catch(failures.instead("publish", undefined, message.guildId));

    return { kind: "deleted", outcome, warned, deleteFailed };
  }

  return { handleMessage };
}

export type AdProtectionRuntime = ReturnType<typeof createAdProtectionRuntime>;
