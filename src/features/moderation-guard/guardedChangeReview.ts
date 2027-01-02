import { sameKnownId } from "../../shared/knownIds.js";
import { createFailureLog, type FailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { RememberUnfinishedSanction } from "./unfinishedSanctions.js";
import { lookupApproval } from "./approvalLookup.js";
import {
  ACTOR_UNKNOWN_OUTCOME,
  APPROVAL_UNREADABLE_OUTCOME,
  SANCTION_UNAVAILABLE_OUTCOME,
  executeElevatedRoleSanction,
  type SanctionOutcome,
  type SanctionServer
} from "./elevatedRoleSanction.js";

export interface GuardSituationReader {
  readSituation: (guildId: string) => Promise<{ guardEnabled: boolean; raidConfirmed: boolean; unavailable?: boolean }>;
}

export type ReportRaidActor = (guildId: string, actorId: string, surface: string) => Promise<unknown>;

type GuardMode = "unreadable" | "off" | "raid" | "on";

interface TrustedAuthors {
  ownerId?: string | null | undefined;
  selfBotId?: string | null;
}

export interface RefusedChange {
  kind: "refused";
  actorId: string | null;
  approvalReadable: boolean;
}

type ChangeDecision<Approval> =
  | { kind: "trusted" }
  | { kind: "approved"; approval: Approval }
  | RefusedChange;

export async function readGuardState(gate: GuardSituationReader, guildId: string, failures: FailureLog): Promise<{ mode: GuardMode; raidConfirmed: boolean }> {
  const situation = await gate.readSituation(guildId).catch(failures.instead("gate.readSituation", null, guildId));
  if (!situation || situation.unavailable) return { mode: "unreadable", raidConfirmed: false };
  const { guardEnabled, raidConfirmed } = situation;
  return { mode: !guardEnabled ? "off" : raidConfirmed ? "raid" : "on", raidConfirmed };
}

export function isTrustedAuthor({ ownerId, selfBotId }: TrustedAuthors, actorId: string | null): boolean {
  return sameKnownId(actorId, ownerId) || sameKnownId(actorId, selfBotId);
}

export async function decideChange<Approval>(
  server: TrustedAuthors,
  actorId: string | null,
  consumeApproval: ((actorId: string) => Promise<Approval | null>) | null,
  onUnreadableApproval: (error: unknown) => unknown
): Promise<ChangeDecision<Approval>> {
  if (isTrustedAuthor(server, actorId)) return { kind: "trusted" };
  if (!actorId || !consumeApproval) return { kind: "refused", actorId, approvalReadable: true };
  const { approval, readable } = await lookupApproval(() => consumeApproval(actorId), onUnreadableApproval);
  return approval ? { kind: "approved", approval } : { kind: "refused", actorId, approvalReadable: readable };
}

export async function escalateRefusedInRaid(
  reportRaidActor: ReportRaidActor,
  guildId: string,
  { actorId, approvalReadable }: RefusedChange,
  surface: string,
  failures: FailureLog
): Promise<void> {
  if (actorId && approvalReadable) await reportRaidActor(guildId, actorId, surface).catch(failures.instead("reportRaidActor", undefined, guildId));
}

export async function sanctionRefusedChange(
  { actorId, approvalReadable }: RefusedChange,
  sanction: { guildId: string; scope: string; reason: string; logger: LoggerFunction; server: SanctionServer | null; retryLater: RememberUnfinishedSanction }
): Promise<SanctionOutcome> {
  if (!actorId) return ACTOR_UNKNOWN_OUTCOME;
  const { guildId, scope, reason, logger, server, retryLater } = sanction;
  const failures = createFailureLog(logger, scope);
  const outcome = !approvalReadable
    ? APPROVAL_UNREADABLE_OUTCOME
    : !server ? { ...SANCTION_UNAVAILABLE_OUTCOME, interrupted: true } : await executeElevatedRoleSanction({
      resolveActor: () => server.resolveActor(actorId),
      botHighestRolePosition: () => server.botHighestRolePosition,
      everyoneRoleId: server.everyoneRoleId,
      reason,
      failures
    });
  if (outcome.ownerInterventionRequired) {
    logger("ERROR", scope, "Sanctiunea autorului nu s-a aplicat complet", {
      guildId,
      actorId,
      blocked: outcome.blocked.length,
      failed: outcome.failed.length,
      verified: outcome.verified
    });
  }
  const retriedLater = outcome.interrupted === true
    && await retryLater(guildId, { actorId, reason }).then(() => true, failures.instead("retryLater", false, guildId));
  return { ...outcome, retriedLater };
}
