import { recordsIn } from "../../../shared/unknownValues.js";
import type { Migration } from "./migrationTypes.js";
import { numberFrom, textFrom } from "../../../shared/plainValues.js";

const m12_moveDeadLettersIntoCollection: Migration = {
  id: 12,
  name: "move-dead-letters-into-collection",
  async up(db) {
    const guilds = db.collection("guilds");
    const deadLetterColl = db.collection("guildDeadLetters");
    const cursor = guilds.find(
      { notificationDeadLetter: { $exists: true } },
      { projection: { notificationDeadLetter: 1 } }
    );
    for await (const guild of cursor) {
      const guildId = String(guild._id);
      const ops: Array<{ updateOne: { filter: Record<string, unknown>; update: Record<string, unknown>; upsert: boolean } }> = [];
      for (const entry of recordsIn(guild.notificationDeadLetter)) {
        const kind = textFrom(entry.kind);
        if (kind !== "update" && kind !== "discount" && kind !== "youtube") continue;
        const doc = {
          guildId,
          kind,
          itemId: textFrom(entry.itemId),
          title: textFrom(entry.title),
          channelId: textFrom(entry.channelId),
          dedupeKey: textFrom(entry.dedupeKey),
          reason: textFrom(entry.reason),
          attempts: numberFrom(entry.attempts) || 0,
          failedAt: entry.failedAt instanceof Date ? entry.failedAt : new Date(textFrom(entry.failedAt || 0))
        };
        ops.push({ updateOne: { filter: doc, update: { $setOnInsert: doc }, upsert: true } });
      }
      if (ops.length) await deadLetterColl.bulkWrite(ops, { ordered: false });
      await guilds.updateOne({ _id: guild._id }, { $unset: { notificationDeadLetter: "" } });
    }
  }
};

export { m12_moveDeadLettersIntoCollection };
