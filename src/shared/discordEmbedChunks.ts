import { callMethod } from "./objectMethods.js";
import { isRecord, recordOf, recordsIn } from "./unknownValues.js";

export const DISCORD_MAX_EMBEDS_PER_MESSAGE = 10;
export const DEFAULT_EMBED_CHAR_BUDGET = 5800;

function strLen(value: unknown): number {
  return typeof value === "string" ? value.length : 0;
}

function readEmbedJson(embed: unknown): Record<string, unknown> {
  try {
    const json = callMethod(embed, "toJSON");
    if (isRecord(json)) return json;
  } catch { void 0; }
  const { data } = recordOf(embed);
  return isRecord(data) ? data : recordOf(embed);
}

export function embedCharCost(embed: unknown): number {
  const json = readEmbedJson(embed);
  let total = strLen(json.title) + strLen(json.description) + strLen(recordOf(json.footer).text) + strLen(recordOf(json.author).name);
  for (const { name, value } of recordsIn(json.fields)) total += strLen(name) + strLen(value);
  return total;
}

export function packEmbedsByBudget<T>(
  items: T[],
  sizeOf: (item: T) => number,
  opts: { maxCount?: number; maxChars?: number } = {}
): T[][] {
  const maxCount = Math.max(1, opts.maxCount ?? DISCORD_MAX_EMBEDS_PER_MESSAGE);
  const maxChars = Math.max(1, opts.maxChars ?? DEFAULT_EMBED_CHAR_BUDGET);
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentChars = 0;
  for (const item of items) {
    const size = Math.max(0, sizeOf(item));
    if (current.length > 0 && (current.length >= maxCount || currentChars + size > maxChars)) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(item);
    currentChars += size;
  }
  if (current.length) chunks.push(current);
  return chunks;
}
