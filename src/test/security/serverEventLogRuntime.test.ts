import { requiredText } from "../requiredValues.js";
import test from "node:test";
import { recordOf } from "../../shared/unknownValues.js";
import assert from "node:assert/strict";
import { AuditLogEvent } from "discord.js";

import { createServerEventLogRuntime } from "../../features/admin-records/serverEventLogRuntime.js";
import type { GuildAuditLogRecord } from "../../features/admin-records/auditLogRepository.js";
import { itemAt } from "../itemAt.js";

interface FakeAuditEntry {
  id: string;
  executor: { id: string; tag: string };
  target: { id: string; tag: string };
  createdTimestamp: number;
  changes?: Array<{ key: string; new?: string }>;
}

function auditRecordOf(value: unknown): GuildAuditLogRecord | null {
  const fields = recordOf(value);
  const kind = fields.kind === "bot" || fields.kind === "server" ? fields.kind : null;
  if (typeof fields.guildId !== "string" || !kind) return null;
  const optionalText = (key: string): string | undefined => typeof fields[key] === "string" ? String(fields[key]) : undefined;
  const at = fields.at instanceof Date || typeof fields.at === "string" ? fields.at : undefined;
  return {
    guildId: fields.guildId,
    kind,
    ...Object.fromEntries(["operationId", "userId", "actorId", "targetId", "command", "action", "result", "details"].flatMap(key => {
      const text = optionalText(key);
      return text === undefined ? [] : [[key, text]];
    })),
    ...(at !== undefined ? { at } : {})
  };
}

function harness(auditEntries: Partial<Record<AuditLogEvent, FakeAuditEntry[]>> = {}) {
  const records: GuildAuditLogRecord[] = [];
  const operationIds = new Set<string>();
  const model = {
    create: async (doc: GuildAuditLogRecord) => { records.push(doc); return doc; },
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const operationId = requiredText(filter.operationId);
      if (operationIds.has(operationId)) return { upsertedCount: 0 };
      operationIds.add(operationId);
      const inserted = auditRecordOf(update.$setOnInsert);
      if (inserted) records.push(inserted);
      return { upsertedCount: 1 };
    },
    find: () => {
      const query = { sort: () => query, skip: () => query, limit: () => query, lean: async () => [] as GuildAuditLogRecord[] };
      return query;
    }
  };
  const observeCalls: Array<{ guildId: string; actorId: string; auditEntryId: string; kind: string }> = [];
  const runtime = createServerEventLogRuntime({
    logger: () => undefined,
    observeMassModeration: async () => undefined,
    GuildAuditLogModel: model,
    now: () => 100_000,
    sleep: async () => undefined,
    memberRemoveDelayMs: 0,
    observeBotAction: async (guildId, actorId, auditEntryId, kind) => { observeCalls.push({ guildId, actorId, auditEntryId, kind }); }
  });
  const guild = {
    id: "g1",
    fetchAuditLogs: async ({ type }: { type: AuditLogEvent; limit: number }) => ({
      entries: auditEntries[type] ?? []
    })
  };
  return { runtime, records, guild, observeCalls, model };
}

function audit(id: string, actorId: string, targetId: string): FakeAuditEntry {
  return {
    id,
    executor: { id: actorId, tag: `actor-${actorId}` },
    target: { id: targetId, tag: `target-${targetId}` },
    createdTimestamp: 99_500
  };
}

test("server log coreleaza actorul pentru canale si roluri si pastreaza tinta separat", async () => {
  const suite = harness({
    [AuditLogEvent.ChannelCreate]: [audit("a1", "mod-1", "c1")],
    [AuditLogEvent.ChannelDelete]: [audit("a2", "mod-1", "c1")],
    [AuditLogEvent.RoleCreate]: [audit("a3", "mod-2", "r1")],
    [AuditLogEvent.RoleDelete]: [audit("a4", "mod-2", "r1")]
  });

  await suite.runtime.handleChannelCreate({ id: "c1", name: "general", type: 0, guild: suite.guild });
  await suite.runtime.handleChannelDelete({ id: "c1", name: "general", guild: suite.guild });
  await suite.runtime.handleRoleCreate({ id: "r1", name: "Mod", guild: suite.guild });
  await suite.runtime.handleRoleDelete({ id: "r1", name: "Mod", guild: suite.guild });

  assert.deepEqual(suite.records.map(record => record.action), [
    "server-channel-created", "server-channel-deleted", "server-role-created", "server-role-deleted"
  ]);
  assert.deepEqual(suite.records.map(record => record.actorId), ["mod-1", "mod-1", "mod-2", "mod-2"]);
  assert.deepEqual(suite.records.map(record => record.targetId), ["c1", "c1", "r1", "r1"]);
});

test("ban si unban afiseaza moderatorul ca actor si membrul sanctionat ca tinta", async () => {
  const suite = harness({
    [AuditLogEvent.MemberBanAdd]: [audit("ban-1", "mod-1", "u9")],
    [AuditLogEvent.MemberBanRemove]: [audit("unban-1", "mod-2", "u9")]
  });

  await suite.runtime.handleGuildBanAdd({ user: { id: "u9", tag: "spammer" }, guild: suite.guild });
  await suite.runtime.handleGuildBanRemove({ user: { id: "u9", tag: "spammer" }, guild: suite.guild });

  assert.deepEqual(suite.records.map(record => record.actorId), ["mod-1", "mod-2"]);
  assert.deepEqual(suite.records.map(record => record.targetId), ["u9", "u9"]);
  assert.deepEqual(suite.records.map(record => record.action), ["server-ban-added", "server-ban-removed"]);
});

test("member remove distinge kick-ul de plecarea voluntara si logheaza join-ul", async () => {
  const kicked = harness({ [AuditLogEvent.MemberKick]: [audit("kick-1", "mod-3", "u7")] });
  await kicked.runtime.handleGuildMemberRemove({ user: { id: "u7", tag: "removed" }, guild: kicked.guild });
  assert.equal(itemAt(kicked.records, 0).action, "server-member-kicked");
  assert.equal(itemAt(kicked.records, 0).actorId, "mod-3");

  const voluntary = harness();
  await voluntary.runtime.handleGuildMemberAdd({ user: { id: "u8", tag: "new" }, guild: voluntary.guild });
  await voluntary.runtime.handleGuildMemberRemove({ user: { id: "u8", tag: "new" }, guild: voluntary.guild });
  assert.deepEqual(voluntary.records.map(record => record.action), ["server-member-joined", "server-member-left"]);
  assert.equal(itemAt(voluntary.records, 1).actorId, "");
  assert.equal(itemAt(voluntary.records, 1).targetId, "u8");
});

test("banul gateway si member remove corelat produc o singura intrare", async () => {
  const suite = harness({ [AuditLogEvent.MemberBanAdd]: [audit("ban-shared", "mod-1", "u9")] });
  const ban = { user: { id: "u9", tag: "spammer" }, guild: suite.guild };
  await suite.runtime.handleGuildBanAdd(ban);
  await suite.runtime.handleGuildMemberRemove(ban);
  assert.equal(suite.records.length, 1);
  assert.equal(itemAt(suite.records, 0).action, "server-ban-added");
});

test("actorul ramane explicit necunoscut cand Audit Log este indisponibil", async () => {
  const suite = harness();
  const unavailableGuild = { id: "g1", fetchAuditLogs: async () => { throw new Error("forbidden"); } };
  await suite.runtime.handleGuildBanAdd({ user: { id: "u9", tag: "spammer" }, guild: unavailableGuild });
  assert.equal(itemAt(suite.records, 0).actorId, "");
  assert.equal(itemAt(suite.records, 0).targetId, "u9");
  assert.match(itemAt(suite.records, 0).details ?? "", /actor=necunoscut/);
});

test("evenimentele de canal/ban/kick alimenteaza contextul de observatie a botului, cheiate pe audit entry ID (audit, #6)", async () => {
  const suite = harness({
    [AuditLogEvent.ChannelCreate]: [audit("a1", "bot-1", "c1")],
    [AuditLogEvent.MemberBanAdd]: [audit("a2", "bot-1", "u1")]
  });
  await suite.runtime.handleChannelCreate({ id: "c1", name: "spam", type: 0, guild: suite.guild });
  await suite.runtime.handleGuildBanAdd({ user: { id: "u1", tag: "victima" }, guild: suite.guild });
  assert.deepEqual(suite.observeCalls, [
    { guildId: "g1", actorId: "bot-1", auditEntryId: "a1", kind: "server-channel-created" },
    { guildId: "g1", actorId: "bot-1", auditEntryId: "a2", kind: "server-ban-added" }
  ]);
});

test("un eveniment fara actor din Audit Log NU alimenteaza contextul de observatie (audit, #6)", async () => {
  const suite = harness();
  await suite.runtime.handleGuildMemberAdd({ user: { id: "u9", tag: "nou" }, guild: suite.guild });
  assert.equal(suite.observeCalls.length, 0, "member-joined nu are actor/audit, deci nu se coreleaza cu vreun bot");
});

test("un timeout nou aplicat de un actor este inregistrat si alimenteaza observatia (audit, #6)", async () => {
  const suite = harness({
    [AuditLogEvent.MemberUpdate]: [audit("a7", "bot-1", "u1")]
  });
  const previous = { user: { id: "u1", tag: "victima" }, communicationDisabledUntil: null, guild: suite.guild };
  const next = { user: { id: "u1", tag: "victima" }, communicationDisabledUntil: new Date(100_000 + 600_000), guild: suite.guild };
  await suite.runtime.handleGuildMemberTimeout(previous, next);
  assert.deepEqual(suite.observeCalls, [
    { guildId: "g1", actorId: "bot-1", auditEntryId: "a7", kind: "server-member-timeout" }
  ]);
});

test("o actualizare de membru fara timeout nou NU produce eveniment (audit, #6)", async () => {
  const suite = harness({ [AuditLogEvent.MemberUpdate]: [audit("a8", "bot-1", "u1")] });
  const expired = { user: { id: "u1" }, communicationDisabledUntil: new Date(100_000 - 1000), guild: suite.guild };
  await suite.runtime.handleGuildMemberTimeout(expired, expired);
  assert.equal(suite.observeCalls.length, 0, "un timeout expirat/neschimbat nu e o actiune noua");
});

test("fara permisiunea View Audit Log cererea nu este repetata, iar evenimentul se salveaza oricum", async () => {
  let requests = 0;
  const actions: unknown[] = [];
  const runtime = createServerEventLogRuntime({
    logger: () => undefined,
    observeBotAction: async () => undefined,
    observeMassModeration: async () => undefined,
    GuildAuditLogModel: {
      create: async doc => doc,
      updateOne: async (_filter: object, update: object) => {
        actions.push(recordOf(recordOf(update).$setOnInsert).action);
        return { upsertedCount: 1 };
      },
      find: () => {
        const query = { sort: () => query, skip: () => query, limit: () => query, lean: async () => [] as GuildAuditLogRecord[] };
        return query;
      }
    },
    sleep: async () => undefined
  });
  await runtime.handleChannelCreate({
    id: "c1",
    name: "general",
    guild: { id: "g1", fetchAuditLogs: async () => { requests++; throw Object.assign(new Error("Missing Permissions"), { code: 50013 }); } }
  });
  assert.equal(requests, 1);
  assert.deepEqual(actions, ["server-channel-created"]);
});

test("un timeout nu este atribuit celui care tocmai a schimbat porecla membrului", async () => {
  const suite = harness({
    [AuditLogEvent.MemberUpdate]: [
      { ...audit("porecla", "mod-1", "u1"), changes: [{ key: "nick" }] },
      { ...audit("timeout", "mod-2", "u1"), changes: [{ key: "communication_disabled_until" }] }
    ]
  });
  const member = { user: { id: "u1", tag: "victima" }, guild: suite.guild };

  await suite.runtime.handleGuildMemberTimeout(
    { ...member, communicationDisabledUntil: null },
    { ...member, communicationDisabledUntil: new Date(100_000 + 600_000) }
  );

  assert.deepEqual(suite.observeCalls.map(call => call.actorId), ["mod-2"]);
});

test("din doua timeout-uri simultane, raspunde cel al carui termen a ramas", async () => {
  const until = 100_000 + 600_000;
  const timeout = (id: string, by: string, at: number) => ({ ...audit(id, by, "u1"), changes: [{ key: "communication_disabled_until", new: new Date(at).toISOString() }] });
  const suite = harness({ [AuditLogEvent.MemberUpdate]: [timeout("scurt", "mod-1", until - 300_000), timeout("lung", "mod-2", until)] });
  const member = { user: { id: "u1", tag: "victima" }, guild: suite.guild };

  await suite.runtime.handleGuildMemberTimeout(
    { ...member, communicationDisabledUntil: null },
    { ...member, communicationDisabledUntil: new Date(until) }
  );

  assert.deepEqual(suite.observeCalls.map(call => call.actorId), ["mod-2"]);
});

test("protectiile primesc ora ban-ului, nu ora la care s-a aflat autorul", async () => {
  let clock = 100_000;
  const moments: number[] = [];
  const runtime = createServerEventLogRuntime({
    logger: () => undefined,
    GuildAuditLogModel: harness().model,
    now: () => clock,
    sleep: async () => undefined,
    observeBotAction: async (_guildId, _actorId, _auditId, _kind, at) => { moments.push(at.getTime()); },
    observeMassModeration: async event => { moments.push(event.at); }
  });
  const entry = { ...audit("ban-1", "mod-1", "u1"), createdTimestamp: clock };
  const guild = { id: "g1", fetchAuditLogs: async () => { clock = 108_000; return { entries: [entry] }; } };

  await runtime.handleGuildBanAdd({ guild, user: { id: "u1" } });

  assert.deepEqual(moments, [100_000, 100_000]);
});

test("un val de ban-uri rapide cu Audit Log lent isi pastreaza toti autorii", async () => {
  let clock = 100_000;
  const targets = Array.from({ length: 30 }, (_, index) => `u${index}`);
  const entries = targets.map((targetId, index) => ({ ...audit(`ban-${index}`, "mod-1", targetId), createdTimestamp: clock })).reverse();
  const counted: string[] = [];
  const runtime = createServerEventLogRuntime({
    logger: () => undefined,
    observeBotAction: async () => undefined,
    GuildAuditLogModel: harness().model,
    now: () => clock,
    sleep: async () => undefined,
    observeMassModeration: async event => { counted.push(event.targetId); }
  });
  const guild = {
    id: "g1",
    fetchAuditLogs: async ({ limit }: { type: AuditLogEvent; limit: number }) => {
      await Promise.resolve();
      clock = 160_000;
      const page = entries.slice(0, limit);
      return { entries: page };
    }
  };

  await Promise.all(targets.map(id => runtime.handleGuildBanAdd({ user: { id }, guild })));

  assert.deepEqual(counted.sort(), [...targets].sort());
});

test("un ban pe care protectia moderation-mass nu il poate numara ramane in log", async () => {
  const logs: Array<{ message: string; meta: unknown }> = [];
  const runtime = createServerEventLogRuntime({
    observeBotAction: async () => undefined,
    GuildAuditLogModel: harness().model,
    now: () => 100_000,
    sleep: async () => undefined,
    logger: (_level, _context, message, meta) => { logs.push({ message, meta }); },
    observeMassModeration: async () => { throw new Error("mongo down"); }
  });
  const guild = { id: "g1", fetchAuditLogs: async () => ({ entries: [audit("ban-1", "mod-1", "u1")] }) };

  await runtime.handleGuildBanAdd({ user: { id: "u1" }, guild });

  assert.equal(logs.length, 1);
  assert.match(itemAt(logs, 0).message, /moderation-mass nu a putut numara un ban/);
  assert.deepEqual(itemAt(logs, 0).meta, { guildId: "g1", actorId: "mod-1", targetId: "u1", error: "mongo down" });
});
