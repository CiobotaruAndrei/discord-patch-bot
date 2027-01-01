import type { OutboxJob } from "../features/notification-outbox/notificationOutbox.js";
import { NOTIFICATION_KINDS, OUTBOX_KINDS } from "../shared/notificationKinds.js";
import { listOf, recordOf, textOf } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";
import { requiredNumber, requiredText } from "./requiredValues.js";

export type OutboxJobDoc = OutboxJob & {
  _id: string;
  lockedUntil?: Date | null;
  lockedBy?: string | null;
  [key: string]: unknown;
};

export function outboxJobDoc(id: string, doc: Record<string, unknown>): OutboxJobDoc {
  const kind = OUTBOX_KINDS.find(candidate => candidate === doc.kind);
  if (!kind) throw new Error(`kind necunoscut in outbox: ${requiredText(doc.kind)}`);
  const history = listOf(doc.history).flatMap(entry => {
    const entryKind = NOTIFICATION_KINDS.find(candidate => candidate === valueAt(entry, "kind"));
    if (!entryKind) return [];
    const fields = recordOf(entry);
    return [{
      kind: entryKind,
      ...(typeof fields.gameKey === "string" ? { gameKey: fields.gameKey } : {}),
      ...(typeof fields.title === "string" ? { title: fields.title } : {}),
      ...(typeof fields.link === "string" ? { link: fields.link } : {}),
      ...(typeof fields.itemId === "string" ? { itemId: fields.itemId } : {})
    }];
  });
  return {
    ...doc,
    _id: id,
    kind,
    guildId: textOf(doc.guildId),
    channelId: textOf(doc.channelId),
    payload: doc.payload,
    attempts: requiredNumber(doc.attempts ?? 0),
    ...(typeof doc.dedupeKey === "string" ? { dedupeKey: doc.dedupeKey } : {}),
    ...(doc.availableAt instanceof Date ? { availableAt: doc.availableAt } : {}),
    ...(doc.createdAt instanceof Date ? { createdAt: doc.createdAt } : {}),
    ...("history" in doc ? { history } : {})
  };
}
