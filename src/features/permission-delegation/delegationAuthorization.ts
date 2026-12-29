"use strict";

import { msg, translated } from "../../shared/language/botLanguage.js";
import { lookupApproval } from "../moderation-guard/approvalLookup.js";
import { ACTOR_UNKNOWN_OUTCOME, APPROVAL_UNREADABLE_OUTCOME, SANCTION_UNAVAILABLE_OUTCOME, describeSanctionOutcome, executeElevatedRoleSanction } from "../moderation-guard/elevatedRoleSanction.js";

import type { PermissionDelegationRuntimeDeps } from "./permissionDelegationContext.js";
import type { SanctionOutcome } from "../moderation-guard/elevatedRoleSanction.js";

type DelegationVerdict = "allow" | "revert-guard" | "revert-unverified" | "revert-raid";

type DelegationAuthorizer = (
  guildId: string,
  actorId: string | null,
  labels: readonly string[],
  targetId: string
) => Promise<DelegationVerdict>;

export function reverts(verdict: DelegationVerdict): boolean {
  return verdict !== "allow";
}

export function createDelegationAuthorizer(deps: PermissionDelegationRuntimeDeps): DelegationAuthorizer {
  return async (guildId, actorId, labels, targetId) => {
    if (!deps.guard) return "revert-guard";
    const situation = await deps.guard.readSituation(guildId);
    if (situation.unavailable) {
      throw new Error(`Starea moderation-guard nu a putut fi citita; permisiunile sensibile (${labels.join(", ")}) pentru ${targetId} au ramas neverificate.`);
    }
    if (!situation.guardEnabled) return "allow";
    if (situation.raidConfirmed) return "revert-raid";
    if (!actorId) return "revert-guard";
    const guard = deps.guard;
    const lookup = await lookupApproval(() => guard.consumeApproval(guildId, actorId, labels, targetId));
    if (!lookup.readable) return "revert-unverified";
    return lookup.approval ? "allow" : "revert-guard";
  };
}

const DELEGATION_SANCTION_REASON =
  msg("Protectie moderation-guard: acordare neautorizata de permisiuni ridicate; rolurile ridicate ale autorului au fost retrase");

export async function sanctionDelegationAuthor(
  deps: PermissionDelegationRuntimeDeps,
  guildId: string,
  actorId: string | null,
  verdict: DelegationVerdict
): Promise<SanctionOutcome> {
  if (!actorId) return ACTOR_UNKNOWN_OUTCOME;
  if (verdict === "revert-unverified") return APPROVAL_UNREADABLE_OUTCOME;

  const context = await deps.sanctionContext(guildId).catch(() => null);
  if (!context) return SANCTION_UNAVAILABLE_OUTCOME;

  return executeElevatedRoleSanction({
    resolveActor: () => context.resolveActor(actorId),
    botHighestRolePosition: () => context.botHighestRolePosition,
    everyoneRoleId: context.everyoneRoleId,
    reason: translated(DELEGATION_SANCTION_REASON)
  });
}

export { describeSanctionOutcome };

export async function reportRaidEscalation(
  deps: PermissionDelegationRuntimeDeps,
  guildId: string,
  actorId: string | null,
  surface: string
): Promise<void> {
  if (!deps.reportRaidActor || !actorId) return;
  await deps.reportRaidActor(guildId, actorId, surface).catch(() => undefined);
}

export function delegationAlertSubject(actorId: string | null, targetId: string): string {
  return `${actorId ?? "nedetectat"}:${targetId}`;
}
