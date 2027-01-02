"use strict";

import { type FailureLog } from "../../shared/failureLog.js";
import { tr } from "../../shared/language/botLanguage.js";
import { SANCTION_RETRY_HOURS } from "./unfinishedSanctions.js";

export interface SanctionRole {
  id: string;
  name: string;
  position: number;
  managed: boolean;
  elevated: boolean;
}

interface SanctionInput {
  actorRoles: readonly SanctionRole[];
  botHighestRolePosition: number | null;
  everyoneRoleId: string | null;
}

export interface SanctionPlan {
  removable: SanctionRole[];
  blocked: SanctionRole[];
}

export function planRoleSanction(input: SanctionInput): SanctionPlan {
  const removable: SanctionRole[] = [];
  const blocked: SanctionRole[] = [];
  const botPosition = input.botHighestRolePosition;

  for (const role of input.actorRoles) {
    if (!role.elevated || role.id === input.everyoneRoleId) continue;
    if (role.managed || botPosition === null || role.position >= botPosition) {
      blocked.push(role);
      continue;
    }
    removable.push(role);
  }

  return { removable, blocked };
}

export interface SanctionActorLike {
  roles: readonly SanctionRole[];
  removeRoles: (roleIds: readonly string[], reason: string) => Promise<unknown>;
}

interface SanctionExecution {
  resolveActor: () => Promise<SanctionActorLike | null>;
  botHighestRolePosition: () => number | null;
  everyoneRoleId: string | null;
  reason: string;
  failures: FailureLog;
}

export interface SanctionOutcome {
  actorKnown: boolean;
  attempted: boolean;
  removed: SanctionRole[];
  blocked: SanctionRole[];
  failed: SanctionRole[];
  verified: boolean;
  ownerInterventionRequired: boolean;
  approvalUnreadable?: boolean;
  interrupted?: boolean;
  retriedLater?: boolean;
}

export const APPROVAL_UNREADABLE_OUTCOME: SanctionOutcome = {
  actorKnown: true,
  attempted: false,
  removed: [],
  blocked: [],
  failed: [],
  verified: false,
  ownerInterventionRequired: true,
  approvalUnreadable: true
};

export const SANCTION_UNAVAILABLE_OUTCOME: SanctionOutcome = {
  actorKnown: true,
  attempted: false,
  removed: [],
  blocked: [],
  failed: [],
  verified: false,
  ownerInterventionRequired: true
};

export const ACTOR_UNKNOWN_OUTCOME: SanctionOutcome = {
  actorKnown: false,
  attempted: false,
  removed: [],
  blocked: [],
  failed: [],
  verified: false,
  ownerInterventionRequired: true
};

export async function executeElevatedRoleSanction(execution: SanctionExecution): Promise<SanctionOutcome> {
  const { failures } = execution;
  let actor: SanctionActorLike | null;
  try {
    actor = await execution.resolveActor();
  } catch (error: unknown) {
    failures.note("resolveActor", error);
    return { ...SANCTION_UNAVAILABLE_OUTCOME, interrupted: true };
  }
  if (!actor) return ACTOR_UNKNOWN_OUTCOME;

  const plan = planRoleSanction({
    actorRoles: actor.roles,
    botHighestRolePosition: execution.botHighestRolePosition(),
    everyoneRoleId: execution.everyoneRoleId
  });

  if (plan.removable.length === 0) {
    return {
      actorKnown: true,
      attempted: true,
      removed: [],
      blocked: plan.blocked,
      failed: [],
      verified: true,
      ownerInterventionRequired: plan.blocked.length > 0
    };
  }

  await actor.removeRoles(plan.removable.map(role => role.id), execution.reason).catch(failures.instead("actor.removeRoles", undefined));

  const after = await execution.resolveActor().catch(failures.instead("execution.resolveActor", null));
  if (!after) {
    return {
      actorKnown: true,
      attempted: true,
      removed: [],
      blocked: plan.blocked,
      failed: plan.removable,
      verified: false,
      ownerInterventionRequired: true,
      interrupted: true
    };
  }

  const stillHeld = new Set(after.roles.map(role => role.id));
  const failed = plan.removable.filter(role => stillHeld.has(role.id));

  return {
    actorKnown: true,
    attempted: true,
    removed: plan.removable.filter(role => !stillHeld.has(role.id)),
    blocked: plan.blocked,
    failed,
    verified: true,
    ownerInterventionRequired: failed.length > 0 || plan.blocked.length > 0,
    interrupted: failed.length > 0
  };
}

function names(roles: readonly SanctionRole[]): string {
  return roles.map(role => role.name).join(", ");
}

export function describeSanctionOutcome(outcome: SanctionOutcome): string {
  const result = describeResult(outcome);
  return outcome.retriedLater ? `${result} ${tr`Botul incearca din nou singur, la fiecare cateva minute, timp de ${SANCTION_RETRY_HOURS} de ore.`}` : result;
}

function describeResult(outcome: SanctionOutcome): string {
  if (!outcome.actorKnown) {
    return tr`Autorul nu a putut fi confirmat, deci nicio sanctiune nu a fost aplicata; interventia ownerului este necesara.`;
  }
  if (outcome.approvalUnreadable) {
    return tr`Aprobarea autorului nu a putut fi citita, deci rolurile lui nu au fost retrase; ownerul verifica daca actiunea era aprobata.`;
  }
  if (!outcome.attempted) {
    return tr`Sanctionarea autorului nu a putut fi initiata pentru ca serverul nu a putut fi citit; interventia ownerului este necesara.`;
  }

  const parts: string[] = [];
  if (outcome.removed.length > 0) parts.push(tr`Roluri eliminate si verificate: ${names(outcome.removed)}.`);
  if (outcome.blocked.length > 0) {
    parts.push(tr`Roluri care NU au putut fi eliminate (gestionate de integrare sau peste rolul botului): ${names(outcome.blocked)}.`);
  }
  if (outcome.failed.length > 0) {
    parts.push(
      outcome.verified
        ? tr`Roluri pe care autorul le are inca dupa incercarea de eliminare: ${names(outcome.failed)}.`
        : tr`Eliminarea nu a putut fi verificata; autorul poate avea inca: ${names(outcome.failed)}.`
    );
  }
  if (parts.length === 0) return tr`Autorul nu avea roluri cu permisiuni ridicate.`;
  if (outcome.ownerInterventionRequired) parts.push(tr`Interventia ownerului este necesara.`);
  return parts.join(" ");
}

export interface SanctionServer {
  botHighestRolePosition: number | null;
  everyoneRoleId: string | null;
  resolveActor: (actorId: string) => Promise<SanctionActorLike | null>;
}
