"use strict";

import { RESOURCE_CHANGE_ACTIONS } from "../resource-state/resourceState.js";
import { WEBHOOK_CHANGE_KINDS } from "../webhook-guard/webhookGuardTypes.js";
import { MASS_MODERATION_ACTIONS } from "../mass-moderation/massModerationTypes.js";
import { STRUCTURE_APPROVAL_ACTIONS, STRUCTURE_APPROVAL_RESOURCE_KINDS } from "../server-structure/serverStructureActions.js";
import { parseRequestedValidity } from "../moderation-guard/permissionRequestApproval.js";
import { BATCH_TARGET_PREFIX, appliesToType, canonicalScope, canonicalTarget } from "../moderation-guard/permissionRequestTypes.js";
import { isElevatedPermissionName } from "../moderation-guard/elevatedPermissions.js";

import type { PermissionRequestType } from "../moderation-guard/permissionRequestTypes.js";
import { type DeferredText, msg, tr } from "../../shared/language/botLanguage.js";

export interface PermissionRequestInput {
  type: PermissionRequestType;
  target: string;
  action: string;
  reason: string;
  amount: number | null;
  permissions: readonly string[];
  botId: string | null;
  duration: string;
}

export interface ValidatedPermissionRequest {
  target: string;
  action: string;
  amount: number | null;
  permissions: string[];
  botId: string | null;
  ttlMs: number | undefined;
}

export type ValidationResult =
  | { ok: true; value: ValidatedPermissionRequest }
  | { ok: false; problem: string };

interface TypeSchema {
  actions: readonly string[];
  targetIsSnowflake: boolean;
  targetLabel: DeferredText;
  requiresPermissions: boolean;
  requiresAmount: boolean;
}

const SNOWFLAKE = /^\d{17,20}$/;

export const REQUEST_SCHEMAS: Readonly<Record<PermissionRequestType, TypeSchema>> = {
  "bot-add": {
    actions: ["add"],
    targetIsSnowflake: true,
    targetLabel: msg("ID-ul botului"),
    requiresPermissions: false,
    requiresAmount: false
  },
  "permission-grant": {
    actions: ["grant"],
    targetIsSnowflake: true,
    targetLabel: msg("ID-ul rolului sau al membrului care primeste permisiunea"),
    requiresPermissions: true,
    requiresAmount: false
  },
  "moderation-mass": {
    actions: MASS_MODERATION_ACTIONS,
    targetIsSnowflake: true,
    targetLabel: msg("ID-ul moderatorului care executa actiunea in masa"),
    requiresPermissions: false,
    requiresAmount: true
  },
  webhook: {
    actions: WEBHOOK_CHANGE_KINDS,
    targetIsSnowflake: true,
    targetLabel: msg("ID-ul canalului"),
    requiresPermissions: false,
    requiresAmount: false
  },
  "server-structure": {
    actions: STRUCTURE_APPROVAL_ACTIONS,
    targetIsSnowflake: true,
    targetLabel: msg("ID-ul canalului sau al rolului"),
    requiresPermissions: false,
    requiresAmount: false
  },
  "protected-resource-change": {
    actions: RESOURCE_CHANGE_ACTIONS,
    targetIsSnowflake: true,
    targetLabel: msg("ID-ul resursei protejate"),
    requiresPermissions: false,
    requiresAmount: false
  }
};

export function validatePermissionRequest(input: PermissionRequestInput): ValidationResult {
  const schema = REQUEST_SCHEMAS[input.type];
  const target = canonicalTarget(input.target);
  const action = input.action.trim().toLowerCase();

  if (!target || !action || !input.reason.trim()) {
    return { ok: false, problem: tr`Tinta, actiunea si motivul sunt obligatorii.` };
  }

  const batch = target.startsWith(BATCH_TARGET_PREFIX) ? target.slice(BATCH_TARGET_PREFIX.length) : null;
  if (batch !== null) {
    if (input.type !== "server-structure") {
      return { ok: false, problem: tr`Aprobarile de lot exista doar pentru server-structure, nu pentru ${input.type}.` };
    }
    if (!STRUCTURE_APPROVAL_RESOURCE_KINDS.includes(batch)) {
      return {
        ok: false,
        problem: tr`Un lot se cere pe un tip de resursa: ${STRUCTURE_APPROVAL_RESOURCE_KINDS.map(kind => `${BATCH_TARGET_PREFIX}${kind}`).join(tr` sau `)}.`
      };
    }
    if (!(typeof input.amount === "number" && Number.isInteger(input.amount) && input.amount > 0)) {
      return { ok: false, problem: tr`Un lot cere o cantitate intreaga si pozitiva: cate operatiuni acopera aprobarea.` };
    }
  } else if (schema.targetIsSnowflake && !SNOWFLAKE.test(target)) {
    return { ok: false, problem: tr`Pentru ${input.type}, tinta trebuie sa fie ${schema.targetLabel} (17-20 cifre).` };
  }

  if (!schema.actions.includes(action)) {
    return {
      ok: false,
      problem: tr`Pentru ${input.type}, actiunea trebuie sa fie una dintre: ${schema.actions.join(", ")}.`
    };
  }

  if (schema.requiresPermissions) {
    if (input.permissions.length === 0) {
      return { ok: false, problem: tr`Pentru ${input.type}, lista de permisiuni este obligatorie.` };
    }
    const unknown = input.permissions.filter(entry => !isElevatedPermissionName(entry));
    if (unknown.length > 0) {
      return {
        ok: false,
        problem: tr`Permisiuni necunoscute sau neprotejate: ${unknown.join(", ")}. Aprobarea are sens doar pentru permisiuni ridicate.`
      };
    }
  }

  if (schema.requiresAmount && (input.amount === null || input.amount <= 0)) {
    return { ok: false, problem: tr`Pentru ${input.type}, cantitatea aprobata trebuie sa fie un numar mai mare ca zero.` };
  }

  if (!schema.requiresAmount && input.amount !== null && input.amount <= 0) {
    return { ok: false, problem: tr`Cantitatea aprobata trebuie sa fie mai mare ca zero.` };
  }

  const botId = input.type === "bot-add" ? target : input.botId ? canonicalTarget(input.botId) || null : null;
  if (botId && !SNOWFLAKE.test(botId)) {
    return { ok: false, problem: tr`ID-ul botului executor trebuie sa aiba 17-20 de cifre.` };
  }

  const foreign: string[] = [];
  if (input.amount !== null && !appliesToType(input.type, "amount")) foreign.push(tr`cantitate`);
  if (input.permissions.length > 0 && !appliesToType(input.type, "permissions")) foreign.push(tr`permisiuni`);
  if (input.type !== "bot-add" && input.botId?.trim() && !appliesToType(input.type, "botId")) foreign.push(tr`bot executor`);
  if (foreign.length > 0) {
    return {
      ok: false,
      problem: tr`Pentru ${input.type} nu se aplica: ${foreign.join(", ")}. `
        + tr`Campurile care nu apartin tipului nu se ignora tacut, fiindca o cerere aprobata cu ele ar parea mai ingusta decat e.`
    };
  }

  const rawDuration = input.duration.trim();
  const ttlMs = rawDuration ? parseRequestedValidity(rawDuration) : null;
  if (rawDuration && ttlMs === null) {
    return { ok: false, problem: tr`Valabilitatea nu este valida. Foloseste un format ca 30m, 2h sau 1d, intre 1 minut si 30 de zile.` };
  }

  const canonical = canonicalScope(input.type, { target, action, amount: input.amount, permissions: [...input.permissions], botId });
  return {
    ok: true,
    value: {
      target: canonical.target,
      action: canonical.action,
      amount: canonical.amount ?? null,
      permissions: canonical.permissions ?? [],
      botId: canonical.botId ?? null,
      ttlMs: ttlMs ?? undefined
    }
  };
}
