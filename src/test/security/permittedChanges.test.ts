import { silentFailures } from "../silentFailures.js";
import test from "node:test";
import assert from "node:assert/strict";
import { AuditLogEvent } from "discord.js";

import { madeByOwner, partMadeByOwner, webhooksDeletedByOwner } from "../../features/anti-raid/ownerChangeProof.js";
import { createPermittedChangeMemory } from "../../features/anti-raid/permittedChangeMemory.js";
import { changeLimitedTo, snapshotChannel, snapshotRole, withPermittedChanges, type PermittedChange } from "../../features/anti-raid/permittedChanges.js";
import type { ProtectedResourceSnapshot } from "../../features/resource-state/resourceState.js";
import { emptyRaidSnapshot, emptyResourceSnapshot } from "./emptySnapshotFixtures.js";

const CAPTURED = new Date("2026-12-29T10:00:00.000Z");
const LATER = new Date(CAPTURED.getTime() + 60_000);

const state = (overrides: Partial<ProtectedResourceSnapshot> = {}): ProtectedResourceSnapshot => ({ ...emptyResourceSnapshot(), name: "general", channelType: 0, ...overrides });
const change = (overrides: Partial<PermittedChange>): PermittedChange => ({ at: LATER, kind: "channel", resourceId: "c1", before: null, after: null, ...overrides });
const overwrite = (id: string, allow: string, deny: string) => ({ id, type: 0, allow, deny });

const snapshot = {
  ...emptyRaidSnapshot(CAPTURED),
  channels: [
    snapshotChannel("cat", state({ name: "Info", channelType: 4 })),
    snapshotChannel("c1", state({ parentId: "cat", topic: "vechi", overwrites: [overwrite("r1", "1024", "0")] }))
  ],
  roles: [snapshotRole("r1", state({ name: "Mod", permissions: "8" }), false)],
  webhooks: [{ webhookId: "w1", channelId: "c1", name: "stiri", avatar: null }]
};

test("redenumirea permisa intra in starea refacuta, iar restul campurilor raman cele dinaintea raidului", () => {
  const kept = withPermittedChanges(snapshot, [change({ before: state({ topic: "atacat" }), after: state({ name: "regulament", topic: "atacat" }) })], []);
  const channel = kept.channels.find(entry => entry.channelId === "c1");
  assert.deepEqual([channel?.name, channel?.topic, channel?.parentId], ["regulament", "vechi", "cat"]);
});

test("o schimbare de dinaintea starii salvate nu se mai aplica o data", () => {
  const old = change({ at: new Date(CAPTURED.getTime() - 1), before: state(), after: state({ name: "vechi" }) });
  assert.deepEqual(withPermittedChanges(snapshot, [old], []), snapshot);
});

test("ce sterge ownerul nu se mai recreeaza, nici ce tinea de resursa stearsa", () => {
  const withoutChannel = withPermittedChanges(snapshot, [change({ resourceId: "c1" })], []);
  assert.deepEqual([withoutChannel.channels.map(entry => entry.channelId), withoutChannel.webhooks], [["cat"], []]);

  const withoutCategory = withPermittedChanges(snapshot, [change({ resourceId: "cat" })], []);
  assert.deepEqual(withoutCategory.channels.map(entry => [entry.channelId, entry.parentId]), [["c1", null]]);

  const withoutRole = withPermittedChanges(snapshot, [change({ kind: "role", resourceId: "r1" })], []);
  assert.deepEqual([withoutRole.roles, withoutRole.channels.find(entry => entry.channelId === "c1")?.overwrites], [[], []]);

  assert.deepEqual(withPermittedChanges(snapshot, [change({ kind: "webhook", resourceId: "w1" })], []).webhooks, []);
});

test("o resursa creata cu voie face parte din starea refacuta", () => {
  const kept = withPermittedChanges(snapshot, [change({ resourceId: "c2", after: state({ name: "anunturi" }) })], []);
  assert.deepEqual(kept.channels.map(entry => entry.name), ["Info", "general", "anunturi"]);
});

test("schimbarea facuta pe resursa recreata ajunge la cea din starea salvata", () => {
  const remaps = [{ previousId: "c1", nextId: "c1-a" }, { previousId: "c1-a", nextId: "c1-b" }, { previousId: "cat", nextId: "cat-a" }];
  const kept = withPermittedChanges(snapshot, [change({ resourceId: "c1-b", before: state({ parentId: "cat-a" }), after: state({ parentId: "cat-a", topic: "nou" }) })], remaps);
  const channel = kept.channels.find(entry => entry.channelId === "c1");
  assert.deepEqual([channel?.topic, channel?.parentId], ["nou", "cat"]);
});

test("din permisiunile unui rol se pastreaza doar bitii schimbati cu voie, nu si cei adaugati de atacator", () => {
  const kept = withPermittedChanges(snapshot, [change({ kind: "role", resourceId: "r1", before: state({ permissions: "12" }), after: state({ permissions: "28" }) })], []);
  assert.equal(kept.roles[0]?.permissions, "24", "bitul 4 era al atacatorului");
});

test("aprobarea unei singure actiuni nu acopera si restul modificarilor", () => {
  const after = changeLimitedTo(["rename"], state({ topic: "vechi" }), state({ name: "nou", topic: "altul", parentId: "alta" }));
  assert.deepEqual([after.name, after.topic, after.parentId], ["nou", "vechi", null]);
});

interface Entry { id: string; action: AuditLogEvent; executorId: string; targetId: string; changes?: unknown[]; extra?: unknown; target?: unknown }

function search(entries: readonly Entry[], resourceId = "c1") {
  const at = Date.now();
  const guild = {
    ownerId: "owner",
    fetchAuditLogs: async ({ type }: { type: number }) => ({ entries: new Map(entries.filter(entry => entry.action === type).map(entry => [entry.id, { createdTimestamp: at, ...entry }])) })
  };
  return { guild, failures: silentFailures, ownerId: "owner", resourceId, at, wait: async () => undefined };
}

test("dintr-o modificare facuta de doi oameni se pastreaza doar partea dovedita a ownerului", async () => {
  const kept = await partMadeByOwner(search([
    { id: "1", action: AuditLogEvent.ChannelUpdate, executorId: "owner", targetId: "c1", changes: [{ key: "name", old: "general", new: "regulament" }] },
    { id: "2", action: AuditLogEvent.ChannelUpdate, executorId: "atacator", targetId: "c1", changes: [{ key: "topic", new: "spam" }] },
    { id: "3", action: AuditLogEvent.ChannelOverwriteCreate, executorId: "owner", targetId: "c1", extra: { id: "r1" }, changes: [{ key: "allow", new: "1024" }, { key: "deny", new: "0" }] }
  ]), "channel", state(), state({ name: "regulament", topic: "spam", overwrites: [overwrite("r1", "1024", "0")] }));
  assert.deepEqual([kept?.name, kept?.topic, kept?.overwrites.length], ["regulament", null, 1]);
});

test("fara dovada in Audit Log nu se pastreaza nimic", async () => {
  assert.equal(await partMadeByOwner(search([]), "channel", state(), state({ name: "altul" })), null);
  assert.equal(await partMadeByOwner(search([]), "channel", state(), state()), null, "fara nicio diferenta nu este nimic de dovedit");
});

test("culoarea unui rol este dovedita si in forma noua din Audit Log", async () => {
  const entries: Entry[] = [{ id: "1", action: AuditLogEvent.RoleUpdate, executorId: "owner", targetId: "r1", changes: [{ key: "colors", new: { primary_color: 255 } }] }];
  assert.equal((await partMadeByOwner(search(entries, "r1"), "role", state({ color: 0 }), state({ color: 255 })))?.color, 255);
});

test("stergerile de canal si de webhook sunt ale ownerului doar cand Audit Log o spune", async () => {
  const deletion = (executorId: string): Entry[] => [{ id: "1", action: AuditLogEvent.ChannelDelete, executorId, targetId: "c1" }];
  assert.deepEqual([await madeByOwner(search(deletion("owner")), "channel", "deleted"), await madeByOwner(search(deletion("altul")), "channel", "deleted")], [true, false]);

  const webhooks: Entry[] = [
    { id: "1", action: AuditLogEvent.WebhookDelete, executorId: "owner", targetId: "w1", target: { id: "w1", channelId: "c1" } },
    { id: "2", action: AuditLogEvent.WebhookDelete, executorId: "altul", targetId: "w2", target: { id: "w2", channelId: "c1" } }
  ];
  assert.deepEqual(await webhooksDeletedByOwner(search(webhooks)), ["w1"]);
});

test("schimbarile ownerului se retin doar pe serverele cu anti-raid pornit", async () => {
  const saved: PermittedChange[] = [];
  const observed = { ...search([{ id: "1", action: AuditLogEvent.ChannelDelete, executorId: "owner", targetId: "c1" }]), guildId: "g1" };
  const memoryWith = (antiRaidEnabled: boolean) => createPermittedChangeMemory(async () => ({ antiRaidEnabled }), async (_guildId, entry) => { saved.push(entry); }, silentFailures);

  await memoryWith(false).deleted("channel", observed);
  await memoryWith(false).remember("g1", change({}));
  assert.equal(saved.length, 0);

  await memoryWith(true).deleted("channel", observed);
  await memoryWith(true).remember("g1", change({ resourceId: "c9" }));
  assert.deepEqual(saved.map(entry => [entry.kind, entry.resourceId, entry.after]), [["channel", "c1", null], ["channel", "c9", null]]);
});

test("un drept refuzat de owner nu ramane si acordat din starea salvata, nici invers", () => {
  const refused = change({ before: state({ overwrites: [overwrite("r1", "0", "0")] }), after: state({ overwrites: [overwrite("r1", "0", "1024")] }) });
  const afterRefusal = withPermittedChanges(snapshot, [refused], []);
  assert.deepEqual(afterRefusal.channels.find(entry => entry.channelId === "c1")?.overwrites, [overwrite("r1", "0", "1024")]);

  const granted = change({ at: new Date(LATER.getTime() + 1), before: state({ overwrites: [overwrite("r1", "0", "0")] }), after: state({ overwrites: [overwrite("r1", "1024", "0")] }) });
  const afterGrant = withPermittedChanges(snapshot, [refused, granted], []);
  assert.deepEqual(afterGrant.channels.find(entry => entry.channelId === "c1")?.overwrites, [overwrite("r1", "1024", "0")]);
});
