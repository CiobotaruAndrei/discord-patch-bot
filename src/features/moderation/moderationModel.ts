import type { WriteCounts } from "../../shared/persistenceOutcome.js";

type LeanQuery = { lean(): Promise<Record<string, unknown> | null> };

export type ModerationGuildModel = {
  findOne(filter: Record<string, unknown>): LeanQuery | Promise<Record<string, unknown> | null>;
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | readonly Record<string, unknown>[],
    options?: Record<string, unknown>
  ): LeanQuery | Promise<Record<string, unknown> | null>;
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | readonly Record<string, unknown>[],
    options?: Record<string, unknown>
  ): Promise<WriteCounts | null | undefined>;
  updateMany?(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | readonly Record<string, unknown>[]
  ): Promise<WriteCounts | null | undefined>;
};

function hasLean(value: unknown): value is LeanQuery {
  return Boolean(value && typeof value === "object" && "lean" in value && typeof value.lean === "function");
}

export async function resolveDocument(value: LeanQuery | Promise<Record<string, unknown> | null>): Promise<Record<string, unknown> | null> {
  return hasLean(value) ? value.lean() : value;
}
