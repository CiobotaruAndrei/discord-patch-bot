import test from "node:test";
import assert from "node:assert/strict";
import { AuditLogEvent } from "discord.js";

import type { AuditEntry } from "../../shared/auditLogReading.js";
import { mayHaveCaused, startedFrom } from "../../features/resource-state/changeEvidence.js";
import { captureSnapshot, type ProtectedResourceSnapshot } from "../../features/resource-state/resourceState.js";

function entry(type: AuditLogEvent, changes: AuditEntry["changes"], overwriteId: string | null = null): AuditEntry {
  return { id: "e1", type, executorId: "mod-1", executorName: null, targetId: "t1", webhookChannelId: null, overwriteId, createdTimestamp: 0, reason: null, changes };
}

function withOverwrites(...overwrites: ReadonlyArray<{ id: string; allow: string; deny?: string }>): ProtectedResourceSnapshot {
  return captureSnapshot({ name: "canal", permissionOverwrites: { cache: new Map(overwrites.map(overwrite => [overwrite.id, { type: 0, deny: "0", ...overwrite }])) } });
}

test("permisiunile unui rol sunt puse pe seama celui a carui valoare a ramas", () => {
  const after = captureSnapshot({ name: "rol", permissions: 40n });
  const set = (key: string, value: unknown): boolean => mayHaveCaused(entry(AuditLogEvent.RoleUpdate, [{ key, old: "0", new: value }]), ["permissions"], after);

  assert.equal(set("permissions", "40"), true);
  assert.equal(set("permissions", "8"), false);
  assert.equal(set("permissions_new", "40"), true);
  assert.equal(set("name", "rol"), false, "o redenumire nu da permisiuni");
  assert.equal(set("permissions", undefined), true, "o intrare fara valoare nu dovedeste contrariul");
});

test("schimbarea potrivita exact pleaca de la starea dinainte", () => {
  const before = captureSnapshot({ name: "rol", permissions: 0n });
  const change = (old: unknown): AuditEntry => entry(AuditLogEvent.RoleUpdate, [{ key: "permissions", old, new: "32" }]);
  assert.equal(startedFrom(change("0"), before), true);
  assert.equal(startedFrom(change("268435488"), before), false, "corectarea facuta de bot ajunge la aceeasi valoare, dar din alta");
  assert.equal(startedFrom(change(undefined), before), false, "fara valoarea veche nu se poate spune");
  assert.equal(startedFrom(entry(AuditLogEvent.ChannelOverwriteUpdate, [{ key: "allow", old: "16", new: "32" }], "a"), withOverwrites({ id: "a", allow: "16" })), true);
});

test("o permisiune de canal se potriveste numai cu overwrite-ul schimbat atunci", () => {
  const before = withOverwrites({ id: "a", allow: "16" });
  const after = withOverwrites({ id: "a", allow: "16" }, { id: "b", allow: "32", deny: "4" });
  const caused = (type: AuditLogEvent, id: string | null, changes: AuditEntry["changes"]): boolean => mayHaveCaused(entry(type, changes, id), ["permissions"], after, before);

  assert.equal(caused(AuditLogEvent.ChannelOverwriteCreate, "b", [{ key: "allow", new: "32" }, { key: "deny", new: "4" }]), true);
  assert.equal(caused(AuditLogEvent.ChannelOverwriteCreate, "b", [{ key: "allow", new: "64" }]), false, "alta valoare decat cea ramasa");
  assert.equal(caused(AuditLogEvent.ChannelOverwriteCreate, "a", [{ key: "allow", new: "16" }]), false, "acest overwrite era deja asa");
  assert.equal(caused(AuditLogEvent.ChannelOverwriteCreate, "c", null), false, "un overwrite inexistent nu a fost creat");
  assert.equal(caused(AuditLogEvent.ChannelOverwriteDelete, "b", null), false, "overwrite-ul inca exista");
  assert.equal(caused(AuditLogEvent.ChannelOverwriteCreate, null, null), true, "fara tinta in jurnal nu se poate exclude");
});

test("stergerea unui overwrite se recunoaste dupa disparitia lui", () => {
  const before = withOverwrites({ id: "a", allow: "16" });
  const removed = (type: AuditLogEvent): boolean => mayHaveCaused(entry(type, null, "a"), ["permissions"], withOverwrites(), before);

  assert.equal(removed(AuditLogEvent.ChannelOverwriteDelete), true);
  assert.equal(removed(AuditLogEvent.ChannelOverwriteUpdate), false);
});
