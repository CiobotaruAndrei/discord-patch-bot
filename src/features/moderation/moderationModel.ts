import type { WriteCounts } from "../../shared/persistenceOutcome.js";

type LeanQuery = { lean(): Promise<Record<string, unknown> | null> };

type LeanListQuery = { lean(): Promise<ReadonlyArray<Record<string, unknown>>> };

export type ModerationGuildModel = {
  find?(filter: Record<string, unknown>, projection?: Record<string, unknown>): LeanListQuery | Promise<ReadonlyArray<Record<string, unknown>>>;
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

export async function resolveDocument(value: LeanQuery | Promise<Record<string, unknown> | null>): Promise<Record<string, unknown> | null> {
  return "lean" in value ? value.lean() : value;
}
