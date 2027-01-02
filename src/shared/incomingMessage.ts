import { tr } from "./language/botLanguage.js";
import { asyncMethodOf, recordsInCollection } from "./objectMethods.js";
import { isRecord, numberOrNull, recordOf, textOf, textOrNull } from "./unknownValues.js";

export interface IncomingAttachment {
  id: string;
  name: string | null;
  url: string;
  contentType: string | null;
  size?: number | undefined;
}

export interface IncomingMessage {
  readonly id: string | null;
  readonly guildId: string;
  readonly guildOwnerId: string | undefined;
  readonly authorId: string;
  readonly authorTag: string;
  readonly bot: boolean;
  readonly channelId: string | null;
  readonly createdAt: number | null;
  readonly text: string;
  readonly attachments: readonly IncomingAttachment[];
  readonly mentionCount: number;
  deleteMessage: () => Promise<unknown>;
}

function pollTexts(value: unknown): string[] {
  const poll = recordOf(value);
  return [poll.question, ...recordsInCollection(poll.answers)].map(entry => textOf(recordOf(entry).text));
}

function attachmentOf(value: Record<string, unknown>): IncomingAttachment {
  return {
    id: textOf(value.id),
    name: textOrNull(value.name),
    url: textOf(value.url),
    contentType: textOrNull(value.contentType),
    size: numberOrNull(value.size) ?? undefined
  };
}

function mentionCountOf(value: unknown): number {
  const mentions = recordOf(value);
  const sizeOf = (collection: unknown): number => numberOrNull(recordOf(collection).size) ?? 0;
  return sizeOf(mentions.users) + sizeOf(mentions.roles) + (mentions.everyone === true ? 1 : 0);
}

export function readIncomingMessage(message: unknown): IncomingMessage | null {
  if (!isRecord(message)) return null;
  const guild = recordOf(message.guild);
  const author = recordOf(message.author);
  const guildId = textOf(guild.id);
  const authorId = textOf(author.id);
  if (!guildId || !authorId) return null;
  const parts = [message, ...recordsInCollection(message.messageSnapshots)];
  return {
    id: textOrNull(message.id),
    guildId,
    guildOwnerId: textOrNull(guild.ownerId) ?? undefined,
    authorId,
    authorTag: textOrNull(author.tag) ?? authorId,
    bot: author.bot === true,
    channelId: textOrNull(recordOf(message.channel).id),
    createdAt: numberOrNull(message.createdTimestamp),
    text: parts.flatMap(part => [textOf(part.content), ...pollTexts(part.poll)]).filter(Boolean).join("\n"),
    attachments: parts.flatMap(part => recordsInCollection(part.attachments)).map(attachmentOf),
    mentionCount: mentionCountOf(message.mentions),
    deleteMessage: async () => {
      const remove = asyncMethodOf(message, "delete");
      if (!remove) throw new Error(tr`lipseste permisiunea sau operatia de stergere`);
      return remove();
    }
  };
}
