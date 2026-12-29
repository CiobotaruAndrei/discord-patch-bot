import { recordsInCollection } from "./objectMethods.js";
import { isRecord, recordOf, textOf } from "./unknownValues.js";

interface VisibleMessage {
  text: string;
  attachments: Record<string, unknown>[];
}

function pollTexts(value: unknown): string[] {
  const poll = recordOf(value);
  return [poll.question, ...recordsInCollection(poll.answers)].map(entry => textOf(recordOf(entry).text));
}

export function visibleMessage(message: unknown): VisibleMessage {
  if (!isRecord(message)) return { text: "", attachments: [] };
  const parts = [message, ...recordsInCollection(message.messageSnapshots)];
  return {
    text: parts.flatMap(part => [textOf(part.content), ...pollTexts(part.poll)]).filter(Boolean).join("\n"),
    attachments: parts.flatMap(part => recordsInCollection(part.attachments))
  };
}
