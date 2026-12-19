import { recordOf } from "../../../shared/unknownValues.js";
import type { Migration } from "./migrationTypes.js";

const DEDUPED_OUTBOX_STATUSES = ["queued", "leased", "delivered-pending", "delivered"];

function isNamespaceMissing(error: unknown): boolean {
  const err = recordOf(error);
  return err.code === 26 || err.codeName === "NamespaceNotFound";
}

const m22_scopeOutboxDedupeIndexToActive: Migration = {
  id: 22,
  name: "scope-outbox-dedupe-index-to-active",
  async up(db) {
    const outbox = db.collection("notificationOutbox");
    if (!outbox.indexes || !outbox.dropIndex || !outbox.createIndex) return;

    let existingIndexes: readonly { name?: string; partialFilterExpression?: Record<string, unknown> }[] = [];
    try {
      existingIndexes = await outbox.indexes();
    } catch (error) {
      if (!isNamespaceMissing(error)) throw error;
    }

    const legacy = existingIndexes.find(index => index.name === "dedupeKey_1");
    const alreadyScoped = Boolean(legacy?.partialFilterExpression && "status" in legacy.partialFilterExpression);
    if (alreadyScoped) return;

    if (legacy) {
      await outbox.dropIndex("dedupeKey_1");
    }

    await outbox.createIndex(
      { dedupeKey: 1 },
      {
        name: "dedupeKey_1",
        unique: true,
        background: true,
        partialFilterExpression: {
          dedupeKey: { $gt: "" },
          status: { $in: DEDUPED_OUTBOX_STATUSES }
        }
      }
    );
  }
};

export { m22_scopeOutboxDedupeIndexToActive };
