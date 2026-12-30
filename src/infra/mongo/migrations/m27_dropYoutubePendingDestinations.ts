import type { Migration } from "./migrationTypes.js";

const m27_dropYoutubePendingDestinations: Migration = {
  id: 27,
  name: "drop-youtube-pending-destinations",
  async up(db) {
    await db.collection("guildSeenYoutube").updateMany({ pendingDestinationIds: { $exists: true } }, { $unset: { pendingDestinationIds: "" } });
  }
};

export { m27_dropYoutubePendingDestinations };
