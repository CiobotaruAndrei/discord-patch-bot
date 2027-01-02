import type { MODERATION_FIELDS } from "../../shared/guildModerationFields.js";
import type { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildSettings } from "./guildSettingsTypes.js";

type GuildField = keyof GuildSettings | typeof MODERATION_FIELDS[number] | typeof SECURITY_FIELDS[number];
type NestedGuildPath = `${GuildField}.${string}`;

type Condition = Record<string, unknown>;
type Pipeline = readonly Condition[];
type UpdateOperator =
  | "$set" | "$unset" | "$inc" | "$min" | "$max" | "$push" | "$pull" | "$pullAll" | "$pop" | "$addToSet" | "$rename" | "$setOnInsert" | "$currentDate";
type StoredOperator = "$set" | "$setOnInsert";

type GuildFieldValue<Field extends keyof GuildSettings> = GuildSettings[Field] extends infer Value
  ? Value extends readonly (infer Item)[] ? readonly Item[] : Value
  : never;
export type GuildFieldHolding<Value> = {
  [Field in keyof GuildSettings]-?: Value extends GuildSettings[Field] ? Field : never
}[keyof GuildSettings];

type KnownFields<Fields> = { [Path in keyof Fields]: Path extends GuildField | NestedGuildPath ? unknown : never };
type StoredFields<Fields> = {
  [Path in keyof Fields]: Path extends keyof GuildSettings ? GuildFieldValue<Path> : Path extends GuildField | NestedGuildPath ? unknown : never
};

type EachFilter<Filters> = { [Index in keyof Filters]: GuildFilter<Filters[Index]> };

export type GuildFilter<Filter> = {
  [Path in keyof Filter]: Path extends "$or" | "$and" ? EachFilter<Filter[Path]>
    : Path extends GuildField | NestedGuildPath ? unknown : never
};

type GuildUpdate<Update> = Update extends Pipeline
  ? { [Index in keyof Update]: { [Stage in keyof Update[Index]]: Stage extends "$set" ? KnownFields<Update[Index][Stage]> : never } }
  : {
    [Operator in keyof Update]: Operator extends StoredOperator ? StoredFields<Update[Operator]>
      : Operator extends UpdateOperator ? KnownFields<Update[Operator]> : never
  };

export interface GuildWriteModel<Result = WriteCounts> {
  updateOne: <Filter extends Condition, Update extends Condition | Pipeline>(
    filter: Filter & GuildFilter<Filter>,
    update: Update & GuildUpdate<Update>,
    options?: Record<string, unknown>
  ) => Promise<Result>;
}

export type GuildSnapshotUpdate = {
  $set?: { [Field in keyof GuildSettings]?: unknown };
  $unset?: { [Field in keyof GuildSettings]?: "" };
};

export interface GuildSnapshotModel {
  updateOne: (filter: { _id: string }, update: GuildSnapshotUpdate, options?: Record<string, unknown>) => Promise<WriteCounts>;
}

export type GuildProjection = { [Field in GuildField]?: 1 } & { _id?: 1 };

export interface GuildFindModel<Document> {
  find: <Filter extends Condition>(filter: Filter & GuildFilter<Filter>, projection?: GuildProjection) => { lean: () => Promise<Document[]> };
}

export interface GuildCountModel {
  countDocuments: <Filter extends Condition>(filter: Filter & GuildFilter<Filter>) => Promise<number>;
}

export interface GuildExistsModel<Found = PromiseLike<unknown>> {
  exists: <Filter extends Condition>(filter: Filter & GuildFilter<Filter>) => Found;
}

type GuildDocument = Promise<Record<string, unknown> | null>;

export interface GuildReadWriteModel<Document = GuildDocument, Result = WriteCounts> extends GuildWriteModel<Result> {
  findOneAndUpdate: <Filter extends Condition, Update extends Condition | Pipeline>(
    filter: Filter & GuildFilter<Filter>,
    update: Update & GuildUpdate<Update>,
    options?: Record<string, unknown>
  ) => Document;
}

export function guildField<Field extends keyof GuildSettings>(field: Field, value: GuildSettings[Field]): Partial<GuildSettings> {
  const fields: Partial<GuildSettings> = {};
  fields[field] = value;
  return fields;
}

export function guildEntry(field: GuildField, value: unknown): { [Field in GuildField]?: unknown } {
  const entry: { [Field in GuildField]?: unknown } = {};
  entry[field] = value;
  return entry;
}

export function guildPaths(field: GuildField | NestedGuildPath, values: Record<string, unknown>): { [path: NestedGuildPath]: unknown } {
  return Object.fromEntries(Object.entries(values).map(([nested, value]) => [`${field}.${nested}`, value]));
}

export function guildPath(field: GuildField, nested: string, value: unknown): { [path: NestedGuildPath]: unknown } {
  return guildPaths(field, { [nested]: value });
}

export function unsetGuildFields(...fields: readonly GuildField[]): { [Field in GuildField]?: "" } {
  const unset: { [Field in GuildField]?: "" } = {};
  for (const field of fields) unset[field] = "";
  return unset;
}
