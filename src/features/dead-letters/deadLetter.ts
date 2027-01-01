"use strict";

import { listOf, recordOf } from "../../shared/unknownValues.js";
import { dateNow } from "../../shared/clock.js";
import type { DeadLetterKind } from "../../shared/notificationKinds.js";

export const NOTIFICATION_DEAD_LETTER_LIMIT = 50;

export interface DeadLetterEntry {
  kind: DeadLetterKind;
  itemId: string;
  title: string;
  channelId: string;
  dedupeKey: string;
  reason: string;
  attempts: number;
  failedAt: Date;
}

interface DeadLetterInput {
  kind: DeadLetterKind;
  itemId: unknown;
  title?: unknown;
  channelId?: unknown;
  dedupeKey?: unknown;
  reason: string;
  attempts: number;
}

export function deadLetterTitleFromPayload(payload: unknown): string {
  const { embeds, content } = recordOf(payload);
  return String(recordOf(listOf(embeds)[0]).title ?? content ?? "").slice(0, 200);
}

export function buildDeadLetterEntry(input: DeadLetterInput): DeadLetterEntry {
  return {
    kind: input.kind,
    itemId: String(input.itemId ?? ""),
    title: String(input.title ?? "").slice(0, 200),
    channelId: String(input.channelId ?? ""),
    dedupeKey: String(input.dedupeKey ?? ""),
    reason: input.reason,
    attempts: input.attempts,
    failedAt: dateNow()
  };
}
