import type { COLLECTION_FIELDS, CollectionName } from "./collectionFields.js";

type Condition = Record<string, unknown>;
type DeclaredPath<Name extends CollectionName> = (typeof COLLECTION_FIELDS)[Name][number];
type TopField<Name extends CollectionName> = Exclude<DeclaredPath<Name>, `${string}.${string}`>;
type OpenField<Name extends CollectionName> = DeclaredPath<Name> extends infer Path ? Path extends `${infer Field}.*` ? Field : never : never;

type WithoutPositions<Path extends string> =
  Path extends `${infer Before}.$.${infer After}` ? WithoutPositions<`${Before}.${After}`>
    : Path extends `${infer Before}.$[${string}].${infer After}` ? WithoutPositions<`${Before}.${After}`>
      : Path extends `${infer Before}.${number}` ? Before
        : Path;

type IsKnown<Name extends CollectionName, Path> = Path extends string
  ? WithoutPositions<Path> extends DeclaredPath<Name> | `${OpenField<Name>}.${string}` ? true : false
  : false;
type KnownPaths<Name extends CollectionName, Fields> = { [Path in keyof Fields]: IsKnown<Name, Path> extends true ? unknown : never };

type LogicalOperator = "$or" | "$and" | "$nor";
type UpdateOperator =
  | "$set" | "$unset" | "$inc" | "$min" | "$max" | "$push" | "$pull" | "$pullAll" | "$pop" | "$addToSet" | "$setOnInsert" | "$currentDate";

type EachFilter<Name extends CollectionName, Filters> = { [Index in keyof Filters]: CheckedFilter<Name, Filters[Index]> };
type CheckedFilter<Name extends CollectionName, Filter> = {
  [Path in keyof Filter]: Path extends LogicalOperator
    ? EachFilter<Name, Filter[Path]>
    : Path extends "$expr" ? unknown : IsKnown<Name, Path> extends true ? unknown : never
};
type CheckedUpdate<Name extends CollectionName, Update> = Update extends readonly Condition[]
  ? { [Index in keyof Update]: { [Stage in keyof Update[Index]]: Stage extends "$set" ? KnownPaths<Name, Update[Index][Stage]> : never } }
  : { [Operator in keyof Update]: Operator extends UpdateOperator ? KnownPaths<Name, Update[Operator]> : never };

export type CollectionFilter<Name extends CollectionName, Filter> = Filter & CheckedFilter<Name, Filter>;
export type CollectionUpdate<Name extends CollectionName, Update> = Update & CheckedUpdate<Name, Update>;
export type CollectionDocument<Name extends CollectionName> = { [Field in TopField<Name>]?: unknown };
export type CollectionCondition<Name extends CollectionName> = CollectionDocument<Name> & { $or?: CollectionCondition<Name>[]; $and?: CollectionCondition<Name>[] };
export type CollectionProjection<Name extends CollectionName> = { [Field in DeclaredPath<Name>]?: 0 | 1 };
export type CollectionSort<Name extends CollectionName> = { [Field in DeclaredPath<Name>]?: 1 | -1 };
