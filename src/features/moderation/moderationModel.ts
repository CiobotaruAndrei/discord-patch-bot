import type { GuildFilter, GuildProjection, GuildReadWriteModel, GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";

type LeanQuery = { lean: () => Promise<Record<string, unknown> | null> };

type LeanListQuery = { lean: () => Promise<ReadonlyArray<Record<string, unknown>>> };

export interface ModerationGuildModel extends GuildReadWriteModel<LeanQuery | Promise<Record<string, unknown> | null>, WriteCounts | null | undefined> {
  find?: <Filter extends Record<string, unknown>>(filter: Filter & GuildFilter<Filter>, projection?: GuildProjection) => LeanListQuery | Promise<ReadonlyArray<Record<string, unknown>>>;
  findOne: <Filter extends Record<string, unknown>>(filter: Filter & GuildFilter<Filter>) => LeanQuery | Promise<Record<string, unknown> | null>;
  updateMany?: GuildWriteModel<WriteCounts | null | undefined>["updateOne"];
}

export async function resolveDocument(value: LeanQuery | Promise<Record<string, unknown> | null>): Promise<Record<string, unknown> | null> {
  return "lean" in value ? value.lean() : value;
}
