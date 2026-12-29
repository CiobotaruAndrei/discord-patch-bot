import { FUTURE_RELEASE_FIELDS } from "../../../shared/guildFutureReleaseFields.js";
import { MODERATION_FIELDS } from "../../../shared/guildModerationFields.js";
import { SECURITY_FIELDS } from "../../../shared/guildSecurityFields.js";
import { YOUTUBE_FIELDS } from "../../../shared/guildYoutubeFields.js";

import type { Migration } from "./migrationTypes.js";

const OWNERS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["guildModeration", MODERATION_FIELDS],
  ["guildSecurity", SECURITY_FIELDS],
  ["guildYoutubeState", YOUTUBE_FIELDS],
  ["guildFutureReleaseState", FUTURE_RELEASE_FIELDS]
];
const RETIRED_OPERATION = "guild-slice-copy";

const m26_finishMovingSettingsOutOfGuilds: Migration = {
  id: 26,
  name: "finish-moving-settings-out-of-guilds",
  async up(db) {
    const guilds = db.collection("guilds");
    for (const [collection, fields] of OWNERS) {
      const owner = db.collection(collection);
      const projection = Object.fromEntries(fields.map(field => [field, 1]));
      const anyField = fields.map(field => ({ [field]: { $exists: true } }));

      for await (const guild of guilds.find({ $or: anyField }, { projection })) {
        const current = await owner.findOne({ _id: guild._id });
        const missing = Object.fromEntries(
          fields
            .filter(field => guild[field] !== undefined && current?.[field] === undefined)
            .map(field => [field, guild[field]])
        );
        if (Object.keys(missing).length > 0) {
          await owner.updateOne({ _id: guild._id }, { $set: missing }, { upsert: true });
        }
        await guilds.updateOne({ _id: guild._id }, { $unset: Object.fromEntries(fields.map(field => [field, ""])) });
      }
    }
    await db.collection("operationJournal").bulkWrite([{ deleteMany: { filter: { kind: RETIRED_OPERATION } } }]);
  }
};

export { m26_finishMovingSettingsOutOfGuilds };
