"use strict";

import { listOf, recordOf, textOf } from "../../shared/unknownValues.js";
import type { OutboxKind } from "../notification-delivery/outboxTypes.js";

import { createHash } from "crypto";

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = recordOf(value);
  const keys = Object.keys(obj).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(",")}}`;
}

export function dedupeKeyFor(job: { guildId: string; channelId: string; kind: OutboxKind; payload: unknown; itemKey?: string | undefined; announces?: readonly string[] | undefined }): string {
  const content = job.announces?.length ? `!${job.announces.toSorted().join("|")}` : job.itemKey ? `#${job.itemKey}` : stableStringify(job.payload);
  const source = `${job.guildId}|${job.channelId}|${job.kind}|${content}`;
  return createHash("sha256").update(source).digest("hex");
}

export function outboxDedupeMarker(dedupeKey: string): string {
  return `id:${dedupeKey.slice(0, 16)}`;
}

export function applyDedupeMarker(payload: Record<string, unknown>, dedupeKey: string | undefined): Record<string, unknown> {
  if (!dedupeKey) return payload;
  const embeds = listOf(payload.embeds);
  if (!embeds.length) return payload;
  const marker = outboxDedupeMarker(dedupeKey);
  const last = { ...recordOf(embeds[embeds.length - 1]) };
  const footer = { ...recordOf(last.footer) };
  const existing = typeof footer.text === "string" ? footer.text : "";
  if (existing.includes(marker)) return payload;
  footer.text = existing ? `${existing} · ${marker}` : marker;
  last.footer = footer;
  const nextEmbeds = embeds.slice();
  nextEmbeds[nextEmbeds.length - 1] = last;
  return { ...payload, embeds: nextEmbeds };
}

export function messageHasDedupeMarker(message: unknown, marker: string): boolean {
  return listOf(recordOf(message).embeds).some(embed => textOf(recordOf(recordOf(embed).footer).text).includes(marker));
}
