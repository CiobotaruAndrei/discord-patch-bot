import type { CollectionName } from "./collectionFields.js";
import type { CollectionDocument } from "./collectionQueries.js";

export interface InsertOnceWrite<Name extends CollectionName> {
  updateOne: {
    filter: CollectionDocument<Name>;
    update: { $setOnInsert?: CollectionDocument<Name>; $set?: CollectionDocument<Name>; $max?: CollectionDocument<Name> };
    upsert: boolean;
  };
}
