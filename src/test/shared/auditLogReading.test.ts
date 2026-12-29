import test from "node:test";
import assert from "node:assert/strict";
import { AuditLogEvent, Collection } from "discord.js";

import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import { deliverAuditEntry, readAuditEntries } from "../../shared/auditLogReading.js";
import { findRaidStructureActor } from "../../app/runtime/antiRaidGuildAdapter.js";
import { adaptStructureGuardGuild } from "../../app/runtime/serverStructureGuildAdapter.js";
import { auditMatch } from "../../features/permission-delegation/permissionDelegationContext.js";
import { createServerEventLogRuntime } from "../../features/admin-records/serverEventLogRuntime.js";

function guildWith(pages: Partial<Record<number, unknown>> = {}) {
  const requests: Array<{ type?: number; limit?: number }> = [];
  const guild = {
    id: "g1",
    fetchAuditLogs: async (options: { type?: number; limit?: number }) => {
      requests.push(options);
      const page = pages[options.type ?? 0] ?? [];
      if (page instanceof Error) throw page;
      return { entries: page };
    }
  };
  return { guild, requests };
}

function entry(id: string, action: AuditLogEvent, targetId: string, executorId = "mod-1") {
  return { id, action, executor: { id: executorId, tag: "Mod" }, target: { id: targetId }, createdTimestamp: Date.now() };
}

const BAN = [AuditLogEvent.MemberBanAdd];
const any = (): boolean => true;

test("jurnalul de audit pastreaza doar valorile cu forma asteptata", async () => {
  const entries = new Collection<string, unknown>([
    ["1", { id: "e1", executor: { id: "u1", bot: true, tag: "Ana" }, target: { id: "t1", channelId: "c1" }, createdTimestamp: 50, reason: "spam", changes: [{ key: "nick" }, null] }],
    ["2", { id: 7, executor: null, target: { id: 9 }, createdTimestamp: "azi" }],
    ["3", null]
  ]);
  const { guild } = guildWith({ [AuditLogEvent.MemberBanAdd]: entries });
  const type = AuditLogEvent.MemberBanAdd;
  assert.deepEqual(await readAuditEntries(guild, BAN, 0, any), [
    { id: "e1", type, executorId: "u1", executorName: "Ana", executorIsBot: true, targetId: "t1", webhookChannelId: "c1", createdTimestamp: 50, reason: "spam", changes: [{ key: "nick" }] },
    { id: "7", type, executorId: null, executorName: null, executorIsBot: null, targetId: null, webhookChannelId: null, createdTimestamp: 0, reason: null, changes: null }
  ]);
  assert.deepEqual(await readAuditEntries(null, BAN, 0, any), []);
});

test("o intrare primita direct de la Discord se foloseste fara nicio cerere", async () => {
  const { guild, requests } = guildWith();
  deliverAuditEntry(guild, entry("e1", AuditLogEvent.ChannelDelete, "c1"));
  deliverAuditEntry(guild, entry("e2", AuditLogEvent.ChannelDelete, "c2", "altul"));
  assert.equal(await adaptStructureGuardGuild(guild, createOwnStructureChanges())?.findStructureActor("channelDelete", "c1"), "mod-1");
  assert.deepEqual(requests, []);
});

test("intrarea care ajunge imediat dupa eveniment este asteptata, nu ceruta", async () => {
  const { guild, requests } = guildWith();
  deliverAuditEntry(guild, entry("e0", AuditLogEvent.RoleCreate, "r0"));
  const reading = readAuditEntries(guild, BAN, Date.now(), candidate => candidate.targetId === "u1");
  deliverAuditEntry(guild, entry("e1", AuditLogEvent.MemberBanAdd, "altcineva"));
  deliverAuditEntry(guild, entry("e2", AuditLogEvent.MemberBanAdd, "u1"));
  assert.deepEqual((await reading).map(found => found.id), ["e2"]);
  assert.deepEqual(requests, []);
});

test("o intrare veche nu este luata drept autorul evenimentului nou", async () => {
  const { guild, requests } = guildWith({ [AuditLogEvent.WebhookUpdate]: [entry("nou", AuditLogEvent.WebhookUpdate, "w1", "autor-nou")] });
  const eventTime = Date.now() - 1_500;
  deliverAuditEntry(guild, entry("vechi", AuditLogEvent.WebhookUpdate, "w1", "autor-vechi"), eventTime - 5_000);
  const found = await readAuditEntries(guild, [AuditLogEvent.WebhookUpdate], eventTime, candidate => candidate.targetId === "w1");
  assert.deepEqual(found.map(candidate => candidate.executorId), ["autor-nou"]);
  assert.equal(requests.length, 1);
});

test("a doua modificare rapida a aceluiasi rol nu este pusa pe autorul primei", async () => {
  const eventTime = Date.now();
  const first = { ...entry("e1", AuditLogEvent.RoleUpdate, "r1", "owner"), createdTimestamp: eventTime - 500 };
  const second = { ...entry("e2", AuditLogEvent.RoleUpdate, "r1", "atacator"), createdTimestamp: eventTime };
  const { guild, requests } = guildWith({ [AuditLogEvent.RoleUpdate]: [second, first] });
  deliverAuditEntry(guild, first, eventTime - 500);
  assert.deepEqual(await auditMatch(guild, AuditLogEvent.RoleUpdate, "r1", eventTime, new Set()), { executorId: "atacator", entryId: "e2" });
  assert.equal(requests.length, 1);

  deliverAuditEntry(guild, second, eventTime);
  assert.equal((await auditMatch(guild, AuditLogEvent.RoleUpdate, "r1", eventTime, new Set())).executorId, "atacator");
  assert.equal(requests.length, 1, "intrarea sosita dupa eveniment nu mai cere jurnalul");
});

test("cine a creat un canal nu este luat drept cel care l-a sters imediat dupa", async () => {
  const { guild, requests } = guildWith({ 0: [{ ...entry("e2", AuditLogEvent.ChannelDelete, "c1"), executor: { id: "atacator", bot: false } }] });
  const eventTime = Date.now();
  deliverAuditEntry(guild, entry("e1", AuditLogEvent.ChannelCreate, "c1", "owner"), eventTime - 500);
  assert.deepEqual(await findRaidStructureActor(guild, "c1", () => eventTime), { id: "atacator", bot: false });
  assert.equal(requests.length, 1);
});

test("fara evenimente primite, jurnalul se cere imediat, cu pagina maxima", async () => {
  const { guild, requests } = guildWith({ [AuditLogEvent.MemberBanAdd]: [entry("e1", AuditLogEvent.MemberBanAdd, "u1")] });
  const startedAt = Date.now();
  assert.equal((await readAuditEntries(guild, BAN, startedAt, any)).length, 1);
  assert.ok(Date.now() - startedAt < 500, "nu asteapta un eveniment pe care serverul nu l-a trimis niciodata");
  assert.deepEqual(requests, [{ type: AuditLogEvent.MemberBanAdd, limit: 100 }]);
});

test("un tip de intrare care nu poate fi citit nu le ascunde pe celelalte", async () => {
  const types = [AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookDelete];
  const failure = new Error("Missing Permissions");
  const partial = guildWith({ [types[0]]: failure, [types[1]]: [entry("e1", AuditLogEvent.WebhookDelete, "w1")] });
  assert.deepEqual((await readAuditEntries(partial.guild, types, 0, any)).map(found => found.id), ["e1"]);
  const broken = guildWith({ [types[0]]: failure, [types[1]]: failure });
  await assert.rejects(readAuditEntries(broken.guild, types, 0, any), /Missing Permissions/);
});

test("anti-raid cere jurnalul cand evenimentul nu spune daca autorul este bot", async () => {
  const { guild, requests } = guildWith({ 0: [{ ...entry("e1", AuditLogEvent.ChannelCreate, "c1"), executor: { id: "bot-1", bot: true } }] });
  const now = Date.now() - 1_500;
  deliverAuditEntry(guild, { id: "e1", action: AuditLogEvent.ChannelCreate, executor: null, executorId: "bot-1", target: { id: "c1" }, createdTimestamp: Date.now() }, now);
  assert.deepEqual(await findRaidStructureActor(guild, "c1", () => now), { id: "bot-1", bot: true });
  assert.equal(requests.length, 1);
});

test("kick-ul primit direct este atribuit autorului fara nicio cerere, chiar daca autorul nu e in cache", async () => {
  const { guild, requests } = guildWith();
  const moderated: string[] = [];
  const query = { sort: () => query, skip: () => query, limit: () => query, lean: async () => [] };
  const runtime = createServerEventLogRuntime({
    GuildAuditLogModel: { create: async doc => doc, updateOne: async () => ({ upsertedCount: 1 }), find: () => query },
    memberRemoveDelayMs: 0,
    observeMassModeration: async event => { moderated.push(`${event.action}:${event.actorId}:${event.targetId}:${event.auditId}`); }
  });
  deliverAuditEntry(guild, { ...entry("k1", AuditLogEvent.MemberKick, "u1"), executor: null, executorId: "mod-9", target: null, targetId: "u1" });
  await runtime.handleGuildMemberRemove({ user: { id: "u1" }, guild });
  assert.deepEqual(moderated, ["kick:mod-9:u1:k1"]);
  assert.deepEqual(requests, []);
});
