import type { Migration } from "./migrationTypes.js";

const MARVEL_RIVALS_DLC_KEYS = ["4406010", "5554080"];

const m23_seedCorrectedMarvelDlc: Migration = {
  id: 23,
  name: "seed-corrected-marvel-dlc",
  async up(db) {
    const seen = db.collection("guildSeenDlc");
    for await (const guild of db.collection("guilds").find({ dlcSubscribed: true }, { projection: { _id: 1 } })) {
      const guildId = String(guild._id);
      await seen.bulkWrite(MARVEL_RIVALS_DLC_KEYS.map(dlcKey => ({
        updateOne: {
          filter: { guildId, gameKey: "marvel", dlcKey },
          update: { $setOnInsert: { guildId, gameKey: "marvel", dlcKey, seenAt: new Date() } },
          upsert: true
        }
      })), { ordered: false });
    }
  }
};

export { m23_seedCorrectedMarvelDlc };
