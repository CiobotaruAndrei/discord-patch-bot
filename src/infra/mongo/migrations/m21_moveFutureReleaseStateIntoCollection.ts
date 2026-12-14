import { FUTURE_RELEASE_FIELDS } from "../../../shared/guildFutureReleaseFields.js";

import type { Migration } from "./migrationTypes.js";

const m21_moveFutureReleaseStateIntoCollection: Migration = {
  id: 21,
  name: "move-future-release-state-into-collection",
  async up(db) {
    const guilds = db.collection("guilds");
    const dedicated = db.collection("guildFutureReleaseState");
    const projection = Object.fromEntries(FUTURE_RELEASE_FIELDS.map(field => [field, 1]));
    const anyField = FUTURE_RELEASE_FIELDS.map(field => ({ [field]: { $exists: true } }));

    for await (const guild of guilds.find({ $or: anyField }, { projection })) {
      const current = await dedicated.findOne({ _id: guild._id });
      const moved = Object.fromEntries(
        FUTURE_RELEASE_FIELDS
          .filter(field => guild[field] !== undefined && current?.[field] === undefined)
          .map(field => [field, guild[field]])
      );
      if (Object.keys(moved).length > 0) {
        await dedicated.updateOne({ _id: guild._id }, { $set: moved }, { upsert: true });
      }
      await guilds.updateOne({ _id: guild._id }, { $unset: Object.fromEntries(FUTURE_RELEASE_FIELDS.map(field => [field, ""])) });
    }
  }
};

export { m21_moveFutureReleaseStateIntoCollection };
