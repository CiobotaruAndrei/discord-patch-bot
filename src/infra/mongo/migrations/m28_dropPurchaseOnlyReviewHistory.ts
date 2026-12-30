import type { Migration } from "./migrationTypes.js";

const m28_dropPurchaseOnlyReviewHistory: Migration = {
  id: 28,
  name: "drop-purchase-only-review-history",
  async up(db) {
    await db.collection("reviewTrendSnapshots").bulkWrite([{ deleteMany: { filter: {} } }]);
  }
};

export { m28_dropPurchaseOnlyReviewHistory };
