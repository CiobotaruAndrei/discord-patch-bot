"use strict";

import { type FailureLog } from "../../shared/failureLog.js";
import type { StructureChangeKind } from "./serverStructureActions.js";
import type { ProtectedResourceSnapshot } from "../resource-state/resourceState.js";
import { tr } from "../../shared/language/botLanguage.js";

type StructureRollbackOperation = "remove-created" | "recreate-deleted";

const ROLLBACK_OPERATIONS: Record<StructureChangeKind, StructureRollbackOperation> = {
  channelCreate: "remove-created",
  roleCreate: "remove-created",
  channelDelete: "recreate-deleted",
  roleDelete: "recreate-deleted"
};

export interface StructureRollbackPort {
  removeCreatedResource: (kind: StructureChangeKind, resourceId: string, reason: string) => Promise<boolean>;
  recreateDeletedResource: (kind: StructureChangeKind, snapshot: ProtectedResourceSnapshot) => Promise<string | null>;
  resourceExists: (kind: StructureChangeKind, resourceId: string) => Promise<boolean>;
}

export interface StructureRollbackOutcome {
  operation: StructureRollbackOperation;
  attempted: boolean;
  reverted: boolean;
  verified: boolean;
  recreatedId: string | null;
  reason: string | null;
}

function skipped(operation: StructureRollbackOperation, reason: string): StructureRollbackOutcome {
  return { operation, attempted: false, reverted: false, verified: false, recreatedId: null, reason };
}

async function removeCreated(
  port: StructureRollbackPort,
  kind: StructureChangeKind,
  resourceId: string,
  reason: string,
  failures: FailureLog
): Promise<StructureRollbackOutcome> {
  const removed = await port.removeCreatedResource(kind, resourceId, reason).catch(failures.instead("port.removeCreatedResource", false));
  const stillThere = await port.resourceExists(kind, resourceId).catch(failures.instead("port.resourceExists", true));
  if (!removed && stillThere) {
    return {
      operation: "remove-created",
      attempted: true,
      reverted: false,
      verified: false,
      recreatedId: null,
      reason: tr`stergerea resursei create fara aprobare a esuat`
    };
  }

  return {
    operation: "remove-created",
    attempted: true,
    reverted: !stillThere,
    verified: !stillThere,
    recreatedId: null,
    reason: stillThere ? tr`resursa creata fara aprobare inca exista dupa stergere` : null
  };
}

async function recreateDeleted(
  port: StructureRollbackPort,
  kind: StructureChangeKind,
  snapshot: ProtectedResourceSnapshot | null,
  failures: FailureLog
): Promise<StructureRollbackOutcome> {
  if (!snapshot) return skipped("recreate-deleted", tr`resursa stearsa nu avea snapshot de recreat`);

  const recreatedId = await port.recreateDeletedResource(kind, snapshot).catch(failures.instead("port.recreateDeletedResource", null));
  if (!recreatedId) {
    return {
      operation: "recreate-deleted",
      attempted: true,
      reverted: false,
      verified: false,
      recreatedId: null,
      reason: tr`recrearea resursei sterse fara aprobare a esuat`
    };
  }

  const exists = await port.resourceExists(kind, recreatedId).catch(failures.instead("port.resourceExists", false));
  return {
    operation: "recreate-deleted",
    attempted: true,
    reverted: true,
    verified: exists,
    recreatedId,
    reason: exists ? null : tr`resursa recreata nu a putut fi confirmata`
  };
}

export async function executeStructureRollback(
  port: StructureRollbackPort,
  kind: StructureChangeKind,
  resourceId: string,
  snapshot: ProtectedResourceSnapshot | null,
  reason: string,
  failures: FailureLog
): Promise<StructureRollbackOutcome> {
  const operation = ROLLBACK_OPERATIONS[kind];
  return operation === "remove-created"
    ? removeCreated(port, kind, resourceId, reason, failures)
    : recreateDeleted(port, kind, snapshot, failures);
}

export function rollbackFailed({ attempted, verified }: StructureRollbackOutcome): boolean {
  return attempted && !verified;
}

export function describeStructureRollback(outcome: StructureRollbackOutcome): string {
  if (!outcome.attempted) return tr`Revenire neincercata: ${outcome.reason ?? tr`motiv necunoscut`}.`;
  if (outcome.operation === "remove-created") {
    return outcome.verified
      ? tr`Revenire: resursa creata fara aprobare a fost stearsa si absenta ei e confirmata.`
      : tr`Revenire incompleta: ${outcome.reason ?? tr`stergerea nu a putut fi confirmata`}.`;
  }
  if (!outcome.recreatedId) return tr`Revenire incompleta: ${outcome.reason ?? tr`recrearea nu a reusit`}.`;
  return outcome.verified
    ? tr`Revenire: resursa stearsa a fost recreata ca \`${outcome.recreatedId}\`; permisiunile si pozitia se verifica de owner.`
    : tr`Revenire partiala: resursa a fost recreata ca \`${outcome.recreatedId}\`, dar prezenta ei nu a putut fi confirmata.`;
}
