"use strict";

import { createFailureLog } from "../../shared/failureLog.js";
import type { RememberUnfinishedSanction } from "../moderation-guard/unfinishedSanctions.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { decideChange, isTrustedAuthor, readGuardState, sanctionRefusedChange, type GuardSituationReader, type RefusedChange } from "../moderation-guard/guardedChangeReview.js";
import { createMassModerationRepository } from "./massModerationRepository.js";
import { approvalSlices, breachesThreshold, describeSlices, describeWindow, distinctTargets, withinWindow } from "./massModerationTypes.js";
import { describeSanctionOutcome, type SanctionServer } from "../moderation-guard/elevatedRoleSanction.js";

import { attributedModerator } from "../moderation/moderationAttribution.js";
import { errorMessage } from "../../shared/errors.js";
import { createKeyedSerial } from "../../shared/keyedSerial.js";

import type { MassModerationModelLike } from "./massModerationRepository.js";
import type { MassModerationAction, MassModerationEvent } from "./massModerationTypes.js";
import { tr, msg, translated } from "../../shared/language/botLanguage.js";

export interface MassModerationGuild extends SanctionServer {
  id: string;
  ownerId: string | null;
  selfBotId?: string | null;
  liftBan(targetId: string, reason: string): Promise<boolean>;
}

export interface MassModerationGate extends GuardSituationReader {
  consumeApprovals(
    guildId: string,
    actorId: string,
    slices: readonly { action: string; amount: number }[]
  ): Promise<{ _id: string }[] | null>;
}

export interface MassModerationDeps {
  MassModerationModel: MassModerationModelLike;
  gate: MassModerationGate;
  publish: (guildId: string, message: string) => Promise<unknown>;
  recordAudit: (guildId: string, entry: { userId: string; action: string; details: string }) => Promise<void>;
  logger?: LoggerFunction;
  retrySanctionLater?: RememberUnfinishedSanction;
  now?: () => number;
}

export type MassModerationOutcome =
  | { kind: "guard-disabled" }
  | { kind: "guard-unavailable" }
  | { kind: "raid-active" }
  | { kind: "below-threshold"; distinct: number }
  | { kind: "allowed-owner" }
  | { kind: "own-automatic-action" }
  | { kind: "allowed-approval"; requestId: string }
  | { kind: "approval-unreadable" }
  | { kind: "already-sanctioned"; liftedBan: boolean }
  | { kind: "sanctioned"; targets: readonly string[]; liftedBans: number; failedBans: number };

const REASON = msg("Protectie moderation-guard: moderare in masa fara aprobare de tip moderation-mass");

export function createMassModerationRuntime(deps: MassModerationDeps) {
  const failures = createFailureLog(deps.logger, "MASS_MODERATION");
  const windows = createMassModerationRepository(deps.MassModerationModel);
  const now = deps.now ?? timeNow;
  const inOrder = createKeyedSerial();

  async function rollbackBans(
    guild: MassModerationGuild,
    events: readonly MassModerationEvent[]
  ): Promise<{ lifted: number; failed: number }> {
    let lifted = 0;
    let failed = 0;
    for (const targetId of distinctTargets(events.filter(event => event.action === "ban"))) {
      const done = await guild.liftBan(targetId, translated(REASON)).catch(failures.instead("guild.liftBan", false, guild.id));
      if (done) lifted += 1;
      else failed += 1;
    }
    return { lifted, failed };
  }

  async function sanction(
    guild: MassModerationGuild,
    actorId: string,
    refusal: RefusedChange,
    events: readonly MassModerationEvent[]
  ): Promise<MassModerationOutcome> {
    const outcome = await sanctionRefusedChange(refusal, {
      guildId: guild.id,
      scope: "MASS_MODERATION",
      reason: translated(REASON),
      logger: deps.logger,
      retryLater: deps.retrySanctionLater,
      server: guild
    });

    const bans = await rollbackBans(guild, events);
    const targets = distinctTargets(events);

    await deps.recordAudit(guild.id, {
      userId: actorId,
      action: "mass-moderation-sanctioned",
      details: `tinte=${targets.join(",")}; banuriRidicate=${bans.lifted}; banuriEsuate=${bans.failed}`
    }).catch(failures.instead("recordAudit", undefined, guild.id));

    const lines = [
      tr`<@${actorId}> a moderat in masa fara aprobare.`,
      tr`Motiv: ${describeWindow(events)}, fara aprobare activa de tip moderation-mass`,
      bans.failed === 0
        ? bans.lifted > 0
          ? tr`Ban-urile au fost ridicate (${bans.lifted}); membrii trebuie reinvitati manual.`
          : tr`Nu existau ban-uri de ridicat; kick-urile nu pot fi anulate, membrii trebuie reinvitati manual.`
        : tr`${bans.lifted} ban-uri ridicate, ${bans.failed} NU au putut fi ridicate; verificare manuala necesara.`,
      describeSanctionOutcome(outcome)
    ];
    await deps.publish(guild.id, lines.join("\n")).catch(failures.instead("publish", undefined, guild.id));

    return { kind: "sanctioned", targets, liftedBans: bans.lifted, failedBans: bans.failed };
  }

  async function rejectFurtherAction(
    guild: MassModerationGuild,
    actorId: string,
    input: { targetId: string; action: MassModerationAction }
  ): Promise<MassModerationOutcome> {
    if (input.action !== "ban") return { kind: "already-sanctioned", liftedBan: false };
    const liftedBan = await guild.liftBan(input.targetId, translated(REASON)).catch(failures.instead("guild.liftBan", false, guild.id));
    await deps.recordAudit(guild.id, {
      userId: actorId,
      action: "mass-moderation-ban-after-sanction",
      details: `tinta=${input.targetId}; banRidicat=${liftedBan ? "da" : "nu"}`
    }).catch(failures.instead("recordAudit", undefined, guild.id));
    await deps.publish(guild.id, liftedBan
      ? tr`<@${actorId}> a mai dat un ban dupa sanctiunea pentru moderare in masa. Banul lui <@${input.targetId}> a fost ridicat; membrul trebuie reinvitat manual.`
      : tr`<@${actorId}> a mai dat un ban dupa sanctiunea pentru moderare in masa. Banul lui <@${input.targetId}> NU a putut fi ridicat; verificare manuala necesara.`
    ).catch(failures.instead("publish", undefined, guild.id));
    return { kind: "already-sanctioned", liftedBan };
  }

  async function handleModerationAction(
    guild: MassModerationGuild,
    executorId: string,
    input: { auditId: string; targetId: string; action: MassModerationAction; reason?: string | null }
  ): Promise<MassModerationOutcome> {
    const current = new Date(now());
    const { mode } = await readGuardState(deps.gate, guild.id, failures);
    if (mode === "unreadable") {
      deps.logger?.("ERROR", "MASS_MODERATION", "Setarile guard-ului nu au putut fi citite; sanctiunea de moderare nu a fost numarata", {
        guildId: guild.id,
        targetId: input.targetId,
        action: input.action
      });
      return { kind: "guard-unavailable" };
    }
    if (mode === "off") return { kind: "guard-disabled" };
    if (mode === "raid") return { kind: "raid-active" };
    const actorId = guild.selfBotId && executorId === guild.selfBotId ? attributedModerator(input.reason) : executorId;
    if (!actorId) return { kind: "own-automatic-action" };
    if (isTrustedAuthor({ ownerId: guild.ownerId }, actorId)) return { kind: "allowed-owner" };

    return inOrder(`${guild.id}:${actorId}`, () => judge(guild, actorId, input, current));
  }

  async function judge(
    guild: MassModerationGuild,
    actorId: string,
    input: { auditId: string; targetId: string; action: MassModerationAction },
    current: Date
  ): Promise<MassModerationOutcome> {
    const window = await windows.record(
      guild.id,
      actorId,
      { auditId: input.auditId, targetId: input.targetId, action: input.action },
      current
    );
    const events = withinWindow(window.events, current);
    if (!breachesThreshold(events)) return { kind: "below-threshold", distinct: distinctTargets(events).length };

    const slices = approvalSlices(events);
    const decision = await decideChange({ ownerId: guild.ownerId }, actorId, author => deps.gate
      .consumeApprovals(guild.id, author, slices.map(slice => ({ action: slice.action, amount: slice.targets.length }))), failures.instead("consumeApprovals", null, guild.id));
    if (decision.kind === "trusted") return { kind: "allowed-owner" };
    if (decision.kind === "approved") {
      await windows.clear(guild.id, actorId).catch(failures.instead("windows.clear", undefined, guild.id));
      return { kind: "allowed-approval", requestId: decision.approval.map(entry => entry._id).join(",") };
    }
    if (!decision.approvalReadable) {
      deps.logger?.("ERROR", "MASS_MODERATION", "Aprobarile nu au putut fi citite; autorul nu a fost sanctionat", { guildId: guild.id, actorId });
      await deps.publish(guild.id, [
        tr`<@${actorId}> a moderat in masa (${describeWindow(events)}), dar aprobarile nu au putut fi citite.`,
        tr`Nicio sanctiune nu a fost aplicata si niciun ban nu a fost ridicat; ownerul verifica daca lotul era aprobat.`
      ].join("\n")).catch(failures.instead("publish", undefined, guild.id));
      return { kind: "approval-unreadable" };
    }
    deps.logger?.("WARN", "MASS_MODERATION", "Lotul nu e acoperit complet de aprobari; nicio aprobare nu a fost consumata", {
      guildId: guild.id,
      actorId,
      lot: describeSlices(slices)
    });

    const claimed = await windows.claimSanction(guild.id, actorId, current).catch((error: unknown) => {
      deps.logger?.("ERROR", "MASS_MODERATION", "Sanctiunea nu a putut fi marcata; se aplica oricum, fiindca lotul nu are aprobare", {
        guildId: guild.id,
        actorId,
        error: errorMessage(error)
      });
      return true;
    });
    if (!claimed) return rejectFurtherAction(guild, actorId, input);

    return sanction(guild, actorId, decision, events);
  }

  return { handleModerationAction };
}
