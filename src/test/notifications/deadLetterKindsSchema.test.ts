import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { buildDeadLetterLogSchemas } from "../../infra/mongo/deadLetterLogSchemas.js";
import { createReportRollbackFailure } from "../../features/notifications/notificationRuntimeContracts.js";
import { createDeadLetterCollection } from "../notificationServiceTestKit.js";
import { DEAD_LETTER_KINDS, NOTIFICATION_KINDS } from "../../shared/notificationKinds.js";
import type { GuildDeadLetterRecord } from "../../features/notifications/deadLetterRepository.js";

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

test("schema guildDeadLetters accepta reconcilierea rollback price-alert si respinge tipuri necunoscute", () => {
  assert.equal(schemaRejects({ guildId: "g1", kind: "price-alert" }), false);
  assert.equal(schemaRejects({ guildId: "g1", kind: "necunoscut" }), true);
  assert.deepEqual([...DEAD_LETTER_KINDS].sort(), [...NOTIFICATION_KINDS, "price-alert"].sort());
});

test("raportul de rollback esuat pentru price-alert scrie o intrare pe care schema reala o accepta", async () => {
  const written: GuildDeadLetterRecord[] = [];
  const warnings: string[] = [];
  const report = createReportRollbackFailure({
    GuildDeadLetterModel: createDeadLetterCollection(written),
    logger: (_level, _context, message) => { warnings.push(message); },
    adminAlert: async () => undefined
  });

  await report({ guildId: "g1", kind: "price-alert", itemId: "elden-ring:EUR" }, new Error("rollback esuat"));

  assert.equal(written.length, 1);
  assert.equal(written[0].kind, "price-alert");
  assert.equal(schemaRejects({ ...written[0] }), false, "intrarea nu mai e respinsa de validarea Mongoose");
  assert.deepEqual(warnings, []);
});
