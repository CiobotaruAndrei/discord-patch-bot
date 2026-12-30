import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { buildDeadLetterLogSchemas } from "../../infra/mongo/deadLetterLogSchemas.js";
import { DEAD_LETTER_KINDS, NOTIFICATION_KINDS } from "../../shared/notificationKinds.js";

const isolated = new mongoose.Mongoose();
const { guildDeadLetterSchema } = buildDeadLetterLogSchemas({ mongoose: isolated });
const GuildDeadLetter = isolated.model("GuildDeadLetter", guildDeadLetterSchema);

function schemaRejects(document: Record<string, unknown>): boolean {
  return new GuildDeadLetter(document).validateSync() !== undefined;
}

test("schema guildDeadLetters accepta fiecare tip de notificare, inclusiv dlc", () => {
  for (const kind of NOTIFICATION_KINDS) {
    assert.equal(schemaRejects({ guildId: "g1", kind }), false, `${kind} trebuie acceptat de enum-ul schemei`);
  }
});

test("schema guildDeadLetters accepta alertele de pret si respinge tipuri necunoscute", () => {
  assert.equal(schemaRejects({ guildId: "g1", kind: "price-alert" }), false);
  assert.equal(schemaRejects({ guildId: "g1", kind: "necunoscut" }), true);
  assert.deepEqual([...DEAD_LETTER_KINDS].sort(), [...NOTIFICATION_KINDS, "price-alert"].sort());
});
