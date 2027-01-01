import { recordsIn } from "../../../shared/unknownValues.js";
import type { Migration } from "./migrationTypes.js";
import { textFrom } from "../../../shared/plainValues.js";

const m8_moveAuditLogsIntoCollection: Migration = {
  id: 8,
  name: "move-audit-logs-into-collection",
  async up(db) {
    const guilds = db.collection("guilds");
    const auditColl = db.collection("guildAuditLogs");
    const cursor = guilds.find(
      { $or: [{ botAuditLog: { $exists: true } }, { serverAuditLog: { $exists: true } }] },
      { projection: { botAuditLog: 1, serverAuditLog: 1 } }
    );
    for await (const guild of cursor) {
      const guildId = String(guild._id);
      const ops: Array<{ updateOne: { filter: Record<string, unknown>; update: Record<string, unknown>; upsert: boolean } }> = [];
      for (const entry of recordsIn(guild.botAuditLog)) {
        const doc = {
          guildId,
          kind: "bot",
          userId: textFrom(entry.userId),
          command: textFrom(entry.command),
          result: textFrom(entry.result),
          details: textFrom(entry.details),
          at: entry.at instanceof Date ? entry.at : new Date(textFrom(entry.at || 0))
        };
        ops.push({ updateOne: { filter: doc, update: { $setOnInsert: doc }, upsert: true } });
      }
      for (const entry of recordsIn(guild.serverAuditLog)) {
        const doc = {
          guildId,
          kind: "server",
          userId: textFrom(entry.userId),
          action: textFrom(entry.action),
          details: textFrom(entry.details),
          at: entry.at instanceof Date ? entry.at : new Date(textFrom(entry.at || 0))
        };
        ops.push({ updateOne: { filter: doc, update: { $setOnInsert: doc }, upsert: true } });
      }
      if (ops.length) await auditColl.bulkWrite(ops, { ordered: false });
      await guilds.updateOne({ _id: guild._id }, { $unset: { botAuditLog: "", serverAuditLog: "" } });
    }
  }
};

export { m8_moveAuditLogsIntoCollection };
