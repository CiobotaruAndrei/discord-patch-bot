export interface InsertOnceWrite {
  updateOne: {
    filter: Record<string, unknown>;
    update: { $setOnInsert?: Record<string, unknown>; $set?: Record<string, unknown>; $max?: Record<string, unknown> };
    upsert: boolean;
  };
}
