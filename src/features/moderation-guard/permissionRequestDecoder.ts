import { dateOrNull, memberOf, numberOrNull, optionalFieldsMatch, textOf, textOrNull, textsIn } from "../../shared/unknownValues.js";
import { PERMISSION_REQUEST_STATUSES, PERMISSION_REQUEST_TYPES, type PermissionRequestRecord } from "./permissionRequestTypes.js";

const PERMISSION_TEXTS = ["approvedTarget", "approvedAction", "approvedBotId", "botId", "resourceKind", "ownerId", "claimBatchId", "cancelReason"];
const PERMISSION_NUMBERS = ["amount", "approvedAmount", "remainingAmount", "requestedTtlMs"];
const DECISION_DATES = ["respondedAt", "usedAt", "expiresAt"];

function optionalTexts(value: unknown): string[] | undefined {
  return value === undefined || value === null ? undefined : textsIn(value);
}

export function decodePermissionRequest(document: Record<string, unknown> | null): PermissionRequestRecord | null {
  if (!document) return null;
  const type = memberOf(PERMISSION_REQUEST_TYPES, document.type);
  const status = memberOf(PERMISSION_REQUEST_STATUSES, document.status);
  const requestedAt = dateOrNull(document.requestedAt);
  const id = textOf(document._id);
  const guildId = textOf(document.guildId);
  const requesterId = textOf(document.requesterId);
  if (!id || !guildId || !requesterId || !type || !status || !requestedAt) return null;
  if (!optionalFieldsMatch(document, PERMISSION_TEXTS, textOrNull)
    || !optionalFieldsMatch(document, PERMISSION_NUMBERS, numberOrNull)
    || !optionalFieldsMatch(document, DECISION_DATES, dateOrNull)) return null;
  return {
    _id: id,
    guildId,
    type,
    status,
    requesterId,
    requestedAt,
    reason: textOf(document.reason),
    target: textOf(document.target),
    action: textOf(document.action),
    amount: numberOrNull(document.amount),
    permissions: optionalTexts(document.permissions),
    botId: textOrNull(document.botId),
    approvedBotId: textOrNull(document.approvedBotId),
    approvedTarget: textOrNull(document.approvedTarget),
    approvedAction: textOrNull(document.approvedAction),
    approvedAmount: numberOrNull(document.approvedAmount),
    approvedPermissions: optionalTexts(document.approvedPermissions),
    ownerId: textOrNull(document.ownerId),
    respondedAt: dateOrNull(document.respondedAt),
    usedAt: dateOrNull(document.usedAt),
    expiresAt: dateOrNull(document.expiresAt),
    cancelReason: textOrNull(document.cancelReason),
    claimBatchId: textOrNull(document.claimBatchId),
    remainingAmount: numberOrNull(document.remainingAmount),
    requestedTtlMs: numberOrNull(document.requestedTtlMs),
    resourceKind: textOrNull(document.resourceKind)
  };
}
