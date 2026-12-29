import { booleanOrNull, dateOrNull, memberOf, numberOrNull, optionalFieldsMatch, recordsIn, textOf, textOrNull } from "../../shared/unknownValues.js";
import { AD_REQUEST_STATUSES, type AdAttemptRecord, type AdRequestRecord } from "./adRequestTypes.js";

const DECISION_DATES = ["respondedAt", "usedAt", "expiresAt"];

export function decodeAdRequest(document: Record<string, unknown> | null): AdRequestRecord | null {
  if (!document) return null;
  const status = memberOf(AD_REQUEST_STATUSES, document.status);
  const requestedAt = dateOrNull(document.requestedAt);
  const id = textOf(document._id);
  const guildId = textOf(document.guildId);
  const requesterId = textOf(document.requesterId);
  if (!id || !guildId || !requesterId || !status || !requestedAt) return null;
  if (!optionalFieldsMatch(document, ["link", "invite", "attachmentUrl", "target", "ownerId"], textOrNull)
    || !optionalFieldsMatch(document, DECISION_DATES, dateOrNull)) return null;
  return {
    _id: id,
    guildId,
    requesterId,
    status,
    requestedAt,
    adText: textOf(document.adText),
    fingerprint: textOf(document.fingerprint),
    link: textOrNull(document.link),
    invite: textOrNull(document.invite),
    attachmentUrl: textOrNull(document.attachmentUrl),
    target: textOrNull(document.target),
    ownerId: textOrNull(document.ownerId),
    respondedAt: dateOrNull(document.respondedAt),
    usedAt: dateOrNull(document.usedAt),
    expiresAt: dateOrNull(document.expiresAt)
  };
}

function decodeAdHistory(value: unknown): AdAttemptRecord["history"] {
  return recordsIn(value).flatMap(entry => {
    const at = dateOrNull(entry.at);
    if (!at) return [];
    const deleted = booleanOrNull(entry.deleted);
    return [{
      at,
      channelId: textOrNull(entry.channelId),
      summary: textOf(entry.summary),
      warned: entry.warned === true,
      ...(deleted === null ? {} : { deleted })
    }];
  });
}

export function decodeAdAttempt(document: Record<string, unknown> | null): AdAttemptRecord | null {
  if (!document) return null;
  return {
    _id: textOf(document._id),
    guildId: textOf(document.guildId),
    userId: textOf(document.userId),
    strikes: numberOrNull(document.strikes) ?? 0,
    totalDeleted: numberOrNull(document.totalDeleted) ?? 0,
    totalDetected: numberOrNull(document.totalDetected) ?? undefined,
    totalWarns: numberOrNull(document.totalWarns) ?? 0,
    lastAttemptAt: dateOrNull(document.lastAttemptAt),
    lastChannelId: textOrNull(document.lastChannelId),
    history: decodeAdHistory(document.history)
  };
}
