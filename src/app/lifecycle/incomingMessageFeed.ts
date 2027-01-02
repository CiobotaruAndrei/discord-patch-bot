import { timeNow } from "../../shared/clock.js";
import { readIncomingMessage, type IncomingMessage } from "../../shared/incomingMessage.js";
import type { LifecycleDiscordMessage, LifecycleEventClient } from "./lifecycleContracts.js";

const FRESH_EDIT_WINDOW_MS = 5 * 60_000;

type MessageChange = "created" | "edited";
type IncomingMessageListener = (message: IncomingMessage, change: MessageChange) => void;

export interface IncomingMessageFeed {
  subscribe: (listener: IncomingMessageListener) => void;
}

function memberEditedContent(previous: LifecycleDiscordMessage, next: LifecycleDiscordMessage): boolean {
  if (next.author?.bot === true) return false;
  if (previous.partial === true) return typeof next.editedTimestamp === "number" && timeNow() - next.editedTimestamp <= FRESH_EDIT_WINDOW_MS;
  return (previous.content ?? "") !== (next.content ?? "");
}

export function createIncomingMessageFeed(client: LifecycleEventClient): IncomingMessageFeed {
  const listeners: IncomingMessageListener[] = [];
  const deliver = (raw: LifecycleDiscordMessage, change: MessageChange): void => {
    const message = readIncomingMessage(raw);
    if (!message || message.authorId === client.user?.id) return;
    for (const listener of listeners) listener(message, change);
  };
  client.on("messageCreate", message => deliver(message, "created"));
  client.on("messageUpdate", (previous, next) => {
    if (next && memberEditedContent(previous, next)) deliver(next, "edited");
  });
  return { subscribe: listener => { listeners.push(listener); } };
}
