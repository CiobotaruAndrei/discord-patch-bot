import { recordsIn } from "../../../shared/unknownValues.js";
import type { Migration } from "./migrationTypes.js";
import { textFrom } from "../../../shared/plainValues.js";

const m11_moveYoutubeErrorsIntoCollection: Migration = {
  id: 11,
  name: "move-youtube-errors-into-collection",
  async up(db) {
    const guilds = db.collection("guilds");
    const errorColl = db.collection("guildYoutubeErrors");
    const cursor = guilds.find(
      { youtubeErrors: { $exists: true } },
      { projection: { youtubeErrors: 1 } }
    );
    for await (const guild of cursor) {
      const guildId = String(guild._id);
      const ops: Array<{ updateOne: { filter: Record<string, unknown>; update: Record<string, unknown>; upsert: boolean } }> = [];
      for (const entry of recordsIn(guild.youtubeErrors)) {
        const doc = {
          guildId,
          channelId: textFrom(entry.channelId),
          channelName: textFrom(entry.channelName),
          message: textFrom(entry.message),
          at: entry.at instanceof Date ? entry.at : new Date(textFrom(entry.at || 0))
        };
        ops.push({ updateOne: { filter: doc, update: { $setOnInsert: doc }, upsert: true } });
      }
      if (ops.length) await errorColl.bulkWrite(ops, { ordered: false });
      await guilds.updateOne({ _id: guild._id }, { $unset: { youtubeErrors: "" } });
    }
  }
};

export { m11_moveYoutubeErrorsIntoCollection };
