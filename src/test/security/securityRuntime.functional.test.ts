import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import { recordOf } from "../../shared/unknownValues.js";
import { requiredText } from "../requiredValues.js";
import { inertRuntimeModels } from "../app/inertRuntimeModels.js";
import { silentFailures } from "../silentFailures.js";
import { inspectContent } from "./inProcessInspection.js";
import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import test from "node:test";
import assert from "node:assert/strict";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";

import { readIncomingMessage } from "../../shared/incomingMessage.js";
import { AuditLogEvent, PermissionFlagsBits } from "discord.js";

import { createSecurityRuntime } from "../../app/runtime/securityRuntime.js";
import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import { permissionRequestStore, type PermissionRequestStore } from "./permissionRequestStore.js";
import type { GuildAuditLogRecord } from "../../features/admin-records/auditLogRepository.js";
import { itemAt } from "../itemAt.js";

function auditModel(records: GuildAuditLogRecord[]) {
  return {
    create: async (record: GuildAuditLogRecord) => {
      records.push(record);
      return record;
    },
    find: () => ({
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => []
    })
  };
}

async function approvedBotAdd(botId: string, requesterId: string): Promise<PermissionRequestStore> {
  const model = permissionRequestStore();
  const repository = createPermissionRequestRepository(model, silentFailures);
  await repository.create({
    requestId: "req-1", guildId: "guild-1", type: "bot-add", requesterId,
    target: botId, action: "add", botId, reason: "bot aprobat de owner"
  });
  await repository.resolve("guild-1", "req-1", "approved", "owner-1", { target: botId, action: "add" });
  return model;
}

function emptyGuildModel() {
  return {
    findOne: async () => null,
    findOneAndUpdate: async () => null,
    updateOne: async () => ({ modifiedCount: 1 })
  };
}

test("un bot fara aprobare exacta este eliminat si auditat", async () => {
  const sent: Array<{ content?: string }> = [];
  const audits: GuildAuditLogRecord[] = [];
  const kicks: string[] = [];
  const now = Date.parse("2026-07-16T12:00:00.000Z");
  const metrics = createMetrics();
  const recorders = createMetricRecorders(metrics);
  const runtime = createSecurityRuntime({
    httpReq: async () => { throw new Error("inspection unavailable"); },
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    inspectContent,
    getGuildSettings: async () => ({
      _id: "guild-1",
      moderationGuardEnabled: true,
      permissionRequestChannelId: "security"
    }),
    client: {
      channels: {
        fetch: async () => ({
          send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); }
        })
      }
    },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel(audits),
    metrics: recorders.security,
    now: () => now
  });

  await runtime.handleGuildMemberAdd({
    guild: {
      id: "guild-1",
      ownerId: "owner-1",
      fetchAuditLogs: async (options: { type: AuditLogEvent }) => {
        assert.equal(options.type, AuditLogEvent.BotAdd);
        return {
          entries: new Map([["entry", {
            target: { id: "bot-1" },
            executor: { id: "requester-1" },
            createdTimestamp: now
          }]])
        };
      }
    },
    user: {
      id: "bot-1",
      tag: "unsafe-bot",
      bot: true,
      createdTimestamp: now - 3_600_000
    },
    roles: {
      cache: new Map([["role-bot", {
        id: "role-bot",
        position: 1,
        permissions: { has: (flag: bigint) => flag === PermissionFlagsBits.Administrator }
      }]])
    },
    kick: async reason => { kicks.push(reason ?? ""); }
  });

  assert.equal(kicks.length, 1);
  assert.equal(metrics.securityBotAddsBlocked, 1);
  assert.equal(itemAt(audits, 0).action, "bot-add-blocked");
  assert.equal(sent.length, 3, "botul neaprobat produce 3 mesaje cu tag owner: eliminare + clasificare + actiune");
  assert.match(itemAt(sent, 0).content ?? "", /Bot neaprobat eliminat/);
  assert.match(itemAt(sent, 1).content ?? "", /suspect/, "la join clasificarea e limitata la suspect, nu risc ridicat (audit, #26)");
  assert.doesNotMatch(itemAt(sent, 1).content ?? "", /risc ridicat/, "dangerous cere activitate confirmata dupa join");
  assert.match(itemAt(sent, 1).content ?? "", /permisiune Administrator \(\+3\)/);
  assert.match(itemAt(sent, 1).content ?? "", /scor 6/);
  assert.match(itemAt(sent, 1).content ?? "", /clasificare limitata la suspect/);
  assert.match(itemAt(sent, 2).content ?? "", /Actiune recomandata pentru bot suspect/);
  assert.ok(sent.every(message => (message.content ?? "").includes("<@owner-1>")), "toate cele 3 mesaje il mentioneaza pe owner");
});

test("ownerul serverului poate adauga un bot direct, fara aprobare one-time (fara kick)", async () => {
  const sent: Array<{ content?: string }> = [];
  const audits: GuildAuditLogRecord[] = [];
  const kicks: string[] = [];
  let consumeAttempts = 0;
  const now = Date.parse("2026-07-16T12:00:00.000Z");
  const metrics = createMetrics();
  const recorders = createMetricRecorders(metrics);
  const store = permissionRequestStore();
  const consumeCounter = { ...store, find(filter: Record<string, unknown>) { consumeAttempts += 1; return store.find(filter); } };
  const runtime = createSecurityRuntime({
    httpReq: async () => { throw new Error("inspection unavailable"); },
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    inspectContent,
    getGuildSettings: async () => ({
      _id: "guild-1",
      moderationGuardEnabled: true,
      permissionRequestChannelId: "security"
    }),
    client: {
      channels: {
        fetch: async () => ({
          send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); }
        })
      }
    },
    PermissionRequestModel: consumeCounter,
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel(audits),
    metrics: recorders.security,
    now: () => now
  });

  await runtime.handleGuildMemberAdd({
    guild: {
      id: "guild-1",
      ownerId: "owner-1",
      fetchAuditLogs: async () => ({
        entries: new Map([["entry", {
          target: { id: "bot-1" },
          executor: { id: "owner-1" },
          createdTimestamp: now
        }]])
      })
    },
    user: {
      id: "bot-1",
      tag: "owner-added-bot",
      bot: true,
      createdTimestamp: now - 3_600_000
    },
    roles: {
      cache: new Map([["role-bot", {
        id: "role-bot",
        position: 1,
        permissions: { has: (flag: bigint) => flag === PermissionFlagsBits.Administrator }
      }]])
    },
    kick: async reason => { kicks.push(reason ?? ""); }
  });

  assert.equal(kicks.length, 0, "botul adaugat de owner NU este eliminat");
  assert.equal(metrics.securityBotAddsBlocked, 0, "metricul de blocari nu creste pentru owner");
  assert.equal(consumeAttempts, 0, "ownerul nu consuma nicio aprobare one-time");
  assert.equal(itemAt(audits, 0).action, "bot-add-owner-direct");
  assert.equal(sent.length, 3, "botul suspect adaugat de owner produce 3 mesaje cu tag owner");
  assert.match(itemAt(sent, 0).content ?? "", /adaugat direct de ownerul serverului/);
  assert.match(itemAt(sent, 1).content ?? "", /aprobare valida pentru intrare \(-1\)/, "aprobarea ownerului scade scorul de risc");
  assert.match(itemAt(sent, 1).content ?? "", /suspect/, "la join clasificarea e limitata la suspect (audit, #26)");
  assert.match(itemAt(sent, 2).content ?? "", /Aprobare: owner direct/);
  assert.match(itemAt(sent, 2).content ?? "", /Actiune recomandata pentru bot suspect/, "botul adaugat de owner ramane cu verificare manuala");
});

test("un bot SUSPECT (nu periculos) produce tot 3 mesaje cu tag owner: admitere + clasificare + actiune (raport post-#705, #1)", async () => {
  const sent: Array<{ content?: string }> = [];
  const audits: GuildAuditLogRecord[] = [];
  const now = Date.parse("2026-07-16T12:00:00.000Z");
  const approvals = await approvedBotAdd("bot-1", "requester-1");
  const runtime = createSecurityRuntime({
    httpReq: async () => { throw new Error("inspection unavailable"); },
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({
      _id: "guild-1",
      moderationGuardEnabled: true,
      permissionRequestChannelId: "security"
    }),
    client: {
      channels: {
        fetch: async () => ({
          send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); }
        })
      }
    },
    PermissionRequestModel: approvals,
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel(audits),
    now: () => now
  });

  await runtime.handleGuildMemberAdd({
    guild: {
      id: "guild-1",
      ownerId: "owner-1",
      fetchAuditLogs: async () => ({
        entries: new Map([["entry", {
          target: { id: "bot-1" },
          executor: { id: "requester-1" },
          createdTimestamp: now
        }]])
      })
    },
    user: {
      id: "bot-1",
      tag: "suspicious-bot",
      bot: true,
      createdTimestamp: now - 20 * 86_400_000
    },
    roles: {
      cache: new Map([["role-bot", {
        id: "role-bot",
        position: 1,
        permissions: { has: (flag: bigint) => flag === PermissionFlagsBits.ManageChannels }
      }]])
    },
    kick: async () => undefined
  });

  assert.equal(sent.length, 3, "un bot suspect produce tot 3 mesaje cu tag owner, nu doar 2");
  assert.match(itemAt(sent, 0).content ?? "", /Bot aprobat adaugat/);
  assert.match(itemAt(sent, 1).content ?? "", /Bot suspect detectat/);
  assert.match(itemAt(sent, 2).content ?? "", /Actiune recomandata pentru bot suspect/);
  assert.doesNotMatch(itemAt(sent, 1).content ?? "", /risc ridicat/, "un bot suspect nu e etichetat drept risc ridicat");
  assert.ok(sent.every(message => (message.content ?? "").includes("<@owner-1>")), "toate cele 3 mesaje il mentioneaza pe owner");
});

test("Audit Log intarziat: solicitantul e gasit la reincercare, botul aprobat nu e eliminat", async () => {
  const sent: Array<{ content?: string }> = [];
  const audits: GuildAuditLogRecord[] = [];
  const kicks: string[] = [];
  const waits: number[] = [];
  let fetchCalls = 0;
  const now = Date.parse("2026-07-16T12:00:00.000Z");
  const approvals = await approvedBotAdd("bot-1", "requester-1");
  const runtime = createSecurityRuntime({
    httpReq: async () => { throw new Error("inspection unavailable"); },
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({
      _id: "guild-1",
      moderationGuardEnabled: true,
      permissionRequestChannelId: "security"
    }),
    client: {
      channels: {
        fetch: async () => ({
          send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); }
        })
      }
    },
    PermissionRequestModel: approvals,
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel(audits),
    now: () => now,
    wait: async ms => { waits.push(ms); }
  });

  await runtime.handleGuildMemberAdd({
    guild: {
      id: "guild-1",
      ownerId: "owner-1",
      fetchAuditLogs: async () => {
        fetchCalls++;
        if (fetchCalls < 2) return { entries: new Map<string, never>() };
        return {
          entries: new Map([["entry", {
            target: { id: "bot-1" },
            executor: { id: "requester-1" },
            createdTimestamp: now
          }]])
        };
      }
    },
    user: {
      id: "bot-1",
      tag: "slow-audit-bot",
      bot: true,
      createdTimestamp: now - 90 * 86_400_000
    },
    kick: async reason => { kicks.push(reason ?? ""); }
  });

  assert.equal(fetchCalls, 2, "Audit Log-ul e recitit dupa prima incercare esuata");
  assert.deepEqual(waits, [1_000], "reincercarea e scurta si controlata");
  assert.equal(kicks.length, 0, "botul aprobat gasit la retry nu este eliminat");
  assert.equal(itemAt(audits, 0).action, "bot-add-approved-used");
  assert.match(itemAt(sent, 0).content ?? "", /Bot aprobat adaugat/);
});

test("solicitant nedetectat dupa toate reincercarile Audit Log => botul e eliminat, cu mesaj explicit", async () => {
  const sent: Array<{ content?: string }> = [];
  const audits: GuildAuditLogRecord[] = [];
  const kicks: string[] = [];
  const waits: number[] = [];
  let fetchCalls = 0;
  const now = Date.parse("2026-07-16T12:00:00.000Z");
  const runtime = createSecurityRuntime({
    httpReq: async () => { throw new Error("inspection unavailable"); },
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({
      _id: "guild-1",
      moderationGuardEnabled: true,
      permissionRequestChannelId: "security"
    }),
    client: {
      channels: {
        fetch: async () => ({
          send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); }
        })
      }
    },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel(audits),
    now: () => now,
    wait: async ms => { waits.push(ms); }
  });

  await runtime.handleGuildMemberAdd({
    guild: {
      id: "guild-1",
      ownerId: "owner-1",
      fetchAuditLogs: async () => { fetchCalls++; return { entries: new Map<string, never>() }; }
    },
    user: {
      id: "bot-1",
      tag: "ghost-bot",
      bot: true,
      createdTimestamp: now - 90 * 86_400_000
    },
    kick: async reason => { kicks.push(reason ?? ""); }
  });

  assert.equal(fetchCalls, 4, "toate reincercarile Audit Log sunt epuizate inainte de eliminare");
  assert.deepEqual(waits, [1_000, 2_000, 4_000]);
  assert.equal(kicks.length, 1, "fara solicitant detectat, botul e eliminat");
  assert.match(itemAt(sent, 0).content ?? "", /nedetectat dupa reincercari/);
});

test("alerta de cont nou include toate campurile si e deduplicata persistent per utilizator (audit, #19)", async () => {
  const sent: Array<{ content?: string }> = [];
  const alerted = new Set<string>();
  const now = Date.parse("2026-07-18T12:00:00.000Z");
  const runtime = createSecurityRuntime({
    httpReq: async () => { throw new Error("inspection unavailable"); },
    isRaidConfirmed: async () => false,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({ _id: "guild-1", newAccountAlertsEnabled: true, newAccountAlertChannelId: "sec" }),
    client: { channels: { fetch: async () => ({ send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); } }) } },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel([]),
    claimNewAccountAlert: async (_guildId: string, userId: string) => {
      if (alerted.has(userId)) return null;
      alerted.add(userId);
      return { token: userId, beginSend: async () => true, markDelivered: async () => true, markSentUnconfirmed: async () => true, release: async () => { alerted.delete(userId); return true; } };
    },
    now: () => now
  });
  const member = {
    guild: { id: "guild-1" },
    joinedTimestamp: now,
    user: { id: "user-7", tag: "newbie", bot: false, createdTimestamp: now - 86_400_000 }
  };

  await runtime.handleGuildMemberAdd(member);
  await runtime.handleGuildMemberAdd(member);

  assert.equal(sent.length, 1, "a doua intrare a aceluiasi cont nou e deduplicata persistent, nu re-alerteaza");
  assert.match(itemAt(sent, 0).content ?? "", /Cont nou detectat/);
  assert.match(itemAt(sent, 0).content ?? "", /ID utilizator: user-7/);
  assert.match(itemAt(sent, 0).content ?? "", /Cont creat: <t:1784289600:f>/);
  assert.match(itemAt(sent, 0).content ?? "", /Intrat pe server: <t:1784376000:f>/);
});

function threatRuntime(input: {
  sent: Array<{ content?: string }>;
  settings?: Partial<GuildSettings>;
  httpReq?: () => Promise<{ data: Buffer; headers: Record<string, string>; status: number }>;
  reputationScan?: () => Promise<"malware" | "clean" | "unknown">;
}) {
  return createSecurityRuntime({
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({
      _id: "guild-1",
      threatProtectionEnabled: true,
      threatAlertChannelId: "security",
      ...input.settings
    }),
    client: {
      channels: {
        fetch: async () => ({
          send: async (payload: DiscordReplyPayload) => { input.sent.push({ content: requiredText(recordOf(payload).content) }); }
        })
      }
    },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel([]),
    httpReq: input.httpReq ?? (async () => { throw new Error("inspection unavailable"); }),
    reputationScan: input.reputationScan
  });
}

function inspect(runtime: ReturnType<typeof createSecurityRuntime>, raw: Record<string, unknown>): Promise<void> {
  const message = readIncomingMessage(raw);
  assert.ok(message, "mesajul de proba are server si autor");
  return runtime.handleMessage(message);
}

const threatMessageBase = {
  guild: { id: "guild-1" },
  author: { id: "user-1", tag: "user", bot: false },
  channel: { id: "general" },
  attachments: new Map<string, never>()
};

test("implicit: incalcarile de politica si resursele neconfirmate NU se sterg — doar alerta cu categoria corecta", async () => {
  const sent: Array<{ content?: string }> = [];
  let deleted = 0;
  const runtime = threatRuntime({ sent });

  await inspect(runtime, {
    ...threatMessageBase,
    content: "@everyone danger",
    delete: async () => { deleted++; }
  });
  await inspect(runtime, {
    ...threatMessageBase,
    content: "https://example.test/unavailable",
    delete: async () => { deleted++; }
  });

  assert.equal(deleted, 0, "fara politica explicita, nimic nu se sterge automat");
  assert.equal(sent.length, 2);
  assert.match(itemAt(sent, 0).content ?? "", /Alerta securitate: continut interzis de regulile serverului/);
  assert.match(itemAt(sent, 0).content ?? "", /incalcare de politica a serverului, nu amenintare informatica/);
  assert.match(itemAt(sent, 0).content ?? "", /nu a sters mesajul/);
  assert.match(itemAt(sent, 1).content ?? "", /nu a sters mesajul/);
  assert.doesNotMatch(itemAt(sent, 1).content ?? "", /example\.test/);
});

test("implicit: un executabil detectat prin continut e tip riscant — alerta fara stergere, nu malware confirmat", async () => {
  const sent: Array<{ content?: string }> = [];
  let deleted = 0;
  const runtime = threatRuntime({
    sent,
    httpReq: async () => ({
      data: Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
      headers: { "content-type": "application/octet-stream" },
      status: 200
    })
  });

  await inspect(runtime, {
    ...threatMessageBase,
    content: "",
    attachments: new Map([["a", { id: "a", name: "installer", url: "https://cdn.example.test/file" }]]),
    delete: async () => { deleted++; }
  });

  assert.equal(deleted, 0, "un instalator legitim nu mai e sters ca malware confirmat");
  assert.match(itemAt(sent, 0).content ?? "", /Alerta securitate: fisier riscant/);
  assert.match(itemAt(sent, 0).content ?? "", /neconfirmata ca malware/);
  assert.match(itemAt(sent, 0).content ?? "", /nu a sters mesajul/);
});

test("un mesaj cu incalcare de politica SI fisier riscant NU se sterge fara confirmare de malware — doar alerta cu verdictul cel mai sever (audit, #24)", async () => {
  const sent: Array<{ content?: string }> = [];
  let deleted = 0;
  const runtime = threatRuntime({
    sent,
    httpReq: async () => ({
      data: Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
      headers: { "content-type": "application/octet-stream" },
      status: 200
    })
  });

  await inspect(runtime, {
    ...threatMessageBase,
    content: "@everyone uite fisierul",
    attachments: new Map([["a", { id: "a", name: "installer", url: "https://cdn.example.test/file" }]]),
    delete: async () => { deleted++; }
  });

  assert.equal(deleted, 0, "risky-file + policy-violation nu mai produc stergere; nu exista optiune de opt-in");
  assert.match(itemAt(sent, 0).content ?? "", /Alerta securitate: fisier riscant/, "alerta raporteaza verdictul cel mai sever");
  assert.match(itemAt(sent, 0).content ?? "", /mentionare in masa/, "motivul incalcarii de politica e pastrat in alerta");
  assert.match(itemAt(sent, 0).content ?? "", /nu a sters mesajul/, "mesajul e pastrat pentru verificare manuala");
});

test("stergerea prin threat protection se produce EXCLUSIV la verdict confirmed, nu la risky-file/policy-violation/uncertain (audit, #24)", async () => {
  const sent: Array<{ content?: string }> = [];
  let deleted = 0;
  const runtime = threatRuntime({ sent });
  await inspect(runtime, {
    ...threatMessageBase,
    content: "@everyone danger",
    delete: async () => { deleted++; }
  });
  assert.equal(deleted, 0, "incalcarea de politica nu se mai sterge automat sub nicio setare");
  assert.match(itemAt(sent, 0).content ?? "", /nu a sters mesajul/);

  const confirmedRuntime = threatRuntime({
    sent,
    httpReq: async () => ({ data: Buffer.from([0x4d, 0x5a, 0x90, 0x00]), headers: { "content-type": "application/octet-stream" }, status: 200 }),
    reputationScan: async () => "malware"
  });
  await inspect(confirmedRuntime, {
    ...threatMessageBase,
    content: "",
    attachments: new Map([["a", { id: "a", name: "installer", url: "https://cdn.example.test/file" }]]),
    delete: async () => { deleted++; }
  });
  assert.equal(deleted, 1, "doar verdictul confirmed de motorul extern produce stergere");
  assert.match(itemAt(sent, 1).content ?? "", /amenintare confirmata/);
});

test("wiring end-to-end: un motor de reputatie care raporteaza malware duce la verdict confirmed si stergerea mesajului (audit, #21)", async () => {
  const sent: Array<{ content?: string }> = [];
  let deleted = 0;
  const runtime = createSecurityRuntime({
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({
      _id: "guild-1",
      threatProtectionEnabled: true,
      threatAlertChannelId: "security"
    }),
    client: {
      channels: {
        fetch: async () => ({
          send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); }
        })
      }
    },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel([]),
    httpReq: async () => ({ data: Buffer.from([0x4d, 0x5a, 0x90, 0x00]), headers: { "content-type": "application/octet-stream" }, status: 200 }),
    reputationScan: async () => "malware"
  });

  await inspect(runtime, {
    guild: { id: "guild-1" },
    author: { id: "user-1", tag: "user", bot: false },
    channel: { id: "general" },
    content: "",
    attachments: new Map([["a", { id: "a", name: "installer", url: "https://cdn.example.test/file" }]]),
    delete: async () => { deleted++; }
  });

  assert.equal(deleted, 1, "verdictul confirmed de motorul de reputatie declanseaza stergerea neconditionata");
  assert.match(itemAt(sent, 0).content ?? "", /Alerta securitate: amenintare confirmata/);
});

test("bot neaprobat care NU poate fi eliminat (ierarhie) => incident critic cu tag owner + audit removal-failed, fara throw (audit, #25)", async () => {
  const sent: Array<{ content?: string }> = [];
  const audits: GuildAuditLogRecord[] = [];
  const now = Date.parse("2026-07-16T12:00:00.000Z");
  const metrics = createMetrics();
  const recorders = createMetricRecorders(metrics);
  const runtime = createSecurityRuntime({
    httpReq: async () => { throw new Error("inspection unavailable"); },
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    inspectContent,
    getGuildSettings: async () => ({ _id: "guild-1", moderationGuardEnabled: true, permissionRequestChannelId: "security" }),
    client: { channels: { fetch: async () => ({ send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); } }) } },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel(audits),
    metrics: recorders.security,
    now: () => now
  });

  await assert.doesNotReject(async () => runtime.handleGuildMemberAdd({
    guild: { id: "guild-1", ownerId: "owner-1", fetchAuditLogs: async () => ({ entries: new Map([["e", { target: { id: "bot-1" }, executor: { id: "requester-1" }, createdTimestamp: now }]]) }) },
    user: { id: "bot-1", tag: "unremovable-bot", bot: true, createdTimestamp: now - 3_600_000 },
    kick: async () => { throw new Error("Missing Permissions / hierarchy"); }
  }));

  assert.equal(metrics.securityBotAddsBlocked, 0, "eliminarea a esuat, deci nu se contorizeaza ca blocare reusita");
  assert.equal(itemAt(audits, 0).action, "bot-add-removal-failed");
  assert.match(itemAt(sent, 0).content ?? "", /INCIDENT CRITIC/);
  assert.match(itemAt(sent, 0).content ?? "", /<@owner-1>/);
});

test("un bot monitorizat care posteaza continut CONFIRMAT periculos => incident critic urgent cu tag owner + stergere + audit (audit, #27)", async () => {
  const sent: Array<{ content?: string }> = [];
  const audits: GuildAuditLogRecord[] = [];
  let deleted = 0;
  const runtime = createSecurityRuntime({
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({ _id: "guild-1", moderationGuardEnabled: true, permissionRequestChannelId: "security" }),
    client: { channels: { fetch: async () => ({ send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); } }) } },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel(audits),
    httpReq: async () => ({ data: Buffer.from([0x4d, 0x5a]), headers: { "content-type": "application/octet-stream" }, status: 200 }),
    reputationScan: async () => "malware"
  });

  await inspect(runtime, {
    guild: { id: "guild-1", ownerId: "owner-1" },
    author: { id: "bot-9", tag: "malicious-bot", bot: true },
    channel: { id: "general" },
    content: "",
    attachments: new Map([["a", { id: "a", name: "payload", url: "https://cdn.example.test/x" }]]),
    delete: async () => { deleted++; }
  });

  assert.equal(deleted, 1, "continutul confirmat periculos al botului e sters");
  assert.equal(itemAt(audits, 0).action, "bot-confirmed-dangerous-activity");
  assert.match(itemAt(sent, 0).content ?? "", /INCIDENT CRITIC/);
  assert.match(itemAt(sent, 0).content ?? "", /<@owner-1>/);
  assert.match(itemAt(sent, 0).content ?? "", /Interventie urgenta/);
});

test("un bot monitorizat care posteaza continut NECONFIRMAT (risky-file) => alerta owner FARA stergere si FARA eliminare (audit, #27)", async () => {
  const sent: Array<{ content?: string }> = [];
  let deleted = 0;
  const runtime = createSecurityRuntime({
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({ _id: "guild-1", moderationGuardEnabled: true, permissionRequestChannelId: "security" }),
    client: { channels: { fetch: async () => ({ send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); } }) } },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel([]),
    httpReq: async () => ({ data: Buffer.from([0x4d, 0x5a]), headers: { "content-type": "application/octet-stream" }, status: 200 })
  });

  await inspect(runtime, {
    guild: { id: "guild-1", ownerId: "owner-1" },
    author: { id: "bot-9", tag: "suspect-bot", bot: true },
    channel: { id: "general" },
    content: "",
    attachments: new Map([["a", { id: "a", name: "tool", url: "https://cdn.example.test/x" }]]),
    delete: async () => { deleted++; }
  });

  assert.equal(deleted, 0, "continutul neconfirmat NU e sters");
  assert.match(itemAt(sent, 0).content ?? "", /Bot monitorizat/);
  assert.match(itemAt(sent, 0).content ?? "", /NU e eliminat automat pentru suspiciune/);
});

test("threat protection inspecteaza mesajele boturilor si fara bot-add protection, o singura data (audit conformitate, #27)", async () => {
  const sent: Array<{ content?: string }> = [];
  let scans = 0;
  const runtime = createSecurityRuntime({
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({ _id: "guild-1", threatProtectionEnabled: true, threatAlertChannelId: "threat" }),
    client: { channels: { fetch: async channelId => ({ id: channelId, send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); } }) } },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel([]),
    httpReq: async () => {
      scans++;
      return { data: Buffer.from([0x4d, 0x5a]), headers: { "content-type": "application/octet-stream" }, status: 200 };
    }
  });

  await inspect(runtime, {
    guild: { id: "guild-1", ownerId: "owner-1" },
    author: { id: "bot-9", tag: "suspect-bot", bot: true },
    channel: { id: "general" },
    attachments: new Map([["a", { id: "a", name: "tool", url: "https://cdn.example.test/x" }]])
  });

  assert.equal(scans, 1);
  assert.equal(sent.length, 1);
  assert.match(itemAt(sent, 0).content ?? "", /Bot monitorizat/);
});

test("esecul stergerii nu blocheaza alerta si auditul amenintarii confirmate (audit conformitate, #28)", async () => {
  const sent: Array<{ content?: string }> = [];
  const audits: GuildAuditLogRecord[] = [];
  const metrics = createMetrics();
  const recorders = createMetricRecorders(metrics);
  const runtime = createSecurityRuntime({
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    inspectContent,
    getGuildSettings: async () => ({ _id: "guild-1", threatProtectionEnabled: true, threatAlertChannelId: "security" }),
    client: { channels: { fetch: async () => ({ send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); } }) } },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel(audits),
    metrics: recorders.security,
    httpReq: async () => ({ data: Buffer.from([0x4d, 0x5a]), headers: { "content-type": "application/octet-stream" }, status: 200 }),
    reputationScan: async () => "malware"
  });

  await assert.doesNotReject(() => inspect(runtime, {
    ...threatMessageBase,
    content: "",
    attachments: new Map([["a", { id: "a", name: "payload", url: "https://cdn.example.test/x" }]]),
    delete: async () => { throw new Error("Missing Permissions"); }
  }));

  assert.equal(metrics.securityThreatsDeleted, 0);
  assert.equal(metrics.securityThreatDeleteFailures, 1);
  assert.equal(sent.length, 1);
  assert.match(itemAt(sent, 0).content ?? "", /mesaj nesters: Missing Permissions/);
  assert.equal(itemAt(audits, 0).action, "confirmed-threat-message");
});

test("amenintarea confirmata este stearsa si auditata chiar daca lipseste canalul de alerte", async () => {
  for (const bot of [false, true]) {
    const audits: GuildAuditLogRecord[] = [];
    let deleted = 0;
    const runtime = createSecurityRuntime({
      isRaidConfirmed: async () => false,
      claimNewAccountAlert: async () => null,
      sanctionContext: async () => null,
      logger: () => undefined,
      retrySanctionLater: async () => undefined,
      metrics: createMetricRecorders(createMetrics()).security,
      inspectContent,
      getGuildSettings: async () => ({ _id: "guild-1", threatProtectionEnabled: true, threatAlertChannelId: "sters" }),
      client: { channels: { fetch: async () => null } },
      PermissionRequestModel: permissionRequestStore(),
      GuildModel: emptyGuildModel(),
      GuildAuditLogModel: auditModel(audits),
      httpReq: async () => ({ data: Buffer.from([0x4d, 0x5a]), headers: { "content-type": "application/octet-stream" }, status: 200 }),
      reputationScan: async () => "malware"
    });

    await assert.rejects(() => inspect(runtime, {
      ...threatMessageBase,
      author: { id: "autor", tag: "autor", bot },
      content: "",
      attachments: new Map([["a", { id: "a", name: "payload", url: "https://cdn.example.test/x" }]]),
      delete: async () => { deleted++; }
    }), /nu este disponibil/);

    assert.equal(deleted, 1);
    assert.equal(audits[0]?.action, bot ? "bot-confirmed-dangerous-activity" : "confirmed-threat-message");
  }
});

test("alerta pentru o amenintare confirmata ajunge pe canal chiar daca baza de date nu raspunde", async () => {
  for (const bot of [false, true]) {
    const sent: Array<{ content?: string }> = [];
    let deleted = 0;
    const down = async () => { throw new Error("Mongo picat"); };
    const runtime = createSecurityRuntime({
      isRaidConfirmed: async () => false,
      claimNewAccountAlert: async () => null,
      sanctionContext: async () => null,
      logger: () => undefined,
      retrySanctionLater: async () => undefined,
      metrics: createMetricRecorders(createMetrics()).security,
      inspectContent,
      getGuildSettings: async () => ({ _id: "guild-1", threatProtectionEnabled: true, threatAlertChannelId: "alerte" }),
      client: { channels: { fetch: async () => ({ send: async (payload: DiscordReplyPayload) => { sent.push({ content: requiredText(recordOf(payload).content) }); } }) } },
      PermissionRequestModel: permissionRequestStore(),
      GuildModel: { findOne: down, findOneAndUpdate: down, updateOne: down },
      GuildAuditLogModel: { ...auditModel([]), create: down },
      httpReq: async () => ({ data: Buffer.from([0x4d, 0x5a]), headers: { "content-type": "application/octet-stream" }, status: 200 }),
      reputationScan: async () => "malware"
    });

    await assert.rejects(() => inspect(runtime, {
      ...threatMessageBase,
      author: { id: "autor", tag: "autor", bot },
      content: "",
      attachments: new Map([["a", { id: "a", name: "payload", url: "https://cdn.example.test/x" }]]),
      delete: async () => { deleted++; }
    }), /Mongo picat/);

    assert.equal(deleted, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0]?.content ?? "", bot ? /INCIDENT CRITIC/ : /Alerta securitate: amenintare confirmata/);
  }
});

test("o alerta mai lunga decat un mesaj Discord ajunge intreaga, pe mai multe pagini", async () => {
  const sent: string[] = [];
  const hosts = Array.from({ length: 32 }, (_, index) => `https://${"subdomeniu-lung-".repeat(3)}${index}.example.net/x`);
  const runtime = createSecurityRuntime({
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({ _id: "guild-1", threatProtectionEnabled: true, threatAlertChannelId: "alerte" }),
    client: { channels: { fetch: async () => ({
      send: async (payload: DiscordReplyPayload) => {
        const content = requiredText(recordOf(payload).content);
        if (content.length > 2000) throw new Error("Invalid Form Body");
        sent.push(content);
      }
    }) } },
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel([]),
    httpReq: async () => ({ status: 200, headers: { "content-type": "application/pdf" }, data: Buffer.from(`%PDF-1.7\n${hosts.join("\n")}\n%%EOF`) })
  });
  await inspect(runtime, {
    id: "m1", guild: { id: "guild-1" }, author: { id: "u1", bot: false }, channel: { id: "c1" }, content: "https://files.example.org/raport.pdf"
  });
  assert.ok(sent.length > 1);
  assert.match(sent.join("\n"), /Rezultat: threat-protection nu a sters mesajul/);
});

test("un site care nu poate fi verificat produce o singura alerta pe zi, iar auditul ramane complet", async () => {
  const sent: Array<{ content?: string }> = [];
  const audits: GuildAuditLogRecord[] = [];
  let time = 1_000_000;
  let channelDown = true;
  const runtime = createSecurityRuntime({
    isRaidConfirmed: async () => false,
    claimNewAccountAlert: async () => null,
    sanctionContext: async () => null,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    metrics: createMetricRecorders(createMetrics()).security,
    inspectContent,
    getGuildSettings: async () => ({ _id: "guild-1", threatProtectionEnabled: true, threatAlertChannelId: "security" }),
    client: { channels: { fetch: async () => ({ send: async (payload: DiscordReplyPayload) => {
      if (channelDown) throw new Error("Discord indisponibil");
      sent.push({ content: requiredText(recordOf(payload).content) });
    } }) } },
    PermissionRequestModel: permissionRequestStore(),
    GuildModel: emptyGuildModel(),
    GuildAuditLogModel: auditModel(audits),
    now: () => time,
    httpReq: async () => { throw new Error("403"); }
  });
  const post = (content: string) => inspect(runtime, { ...threatMessageBase, content });

  await assert.rejects(() => post("https://magazin.example.test/a"), /Discord indisponibil/);
  channelDown = false;
  await post("https://magazin.example.test/a");
  await post("https://magazin.example.test/b");
  assert.equal(sent.length, 1, "o alerta netrimisa nu consuma dreptul la alerta");
  assert.match(itemAt(sent, 0).content ?? "", /acelasi site/);
  await post("https://alt-site.example.test/");
  assert.equal(sent.length, 2);
  await post("@everyone https://magazin.example.test/c");
  assert.equal(sent.length, 3, "un alt motiv de alerta nu este ascuns de site-ul deja anuntat");
  time += 24 * 60 * 60_000;
  await post("https://magazin.example.test/a");
  assert.equal(sent.length, 4);
  assert.equal(audits.length, 6);
  await Promise.all(Array.from({ length: 10 }, () => post("https://rafala.example.test/")));
  assert.equal(sent.length, 5, "zece mesaje simultane cu acelasi site produc o singura alerta");
});

test("acelasi motiv de la acelasi membru produce o singura alerta in 10 minute, fara sa ascunda alt membru", async () => {
  const sent: Array<{ content?: string }> = [];
  const runtime = threatRuntime({ sent });
  const spam = { ...threatMessageBase, content: "@everyone danger" };
  await inspect(runtime, spam);
  await inspect(runtime, spam);
  assert.equal(sent.length, 1, "un val de mesaje identice nu ingroapa canalul de alerte");
  assert.match(itemAt(sent, 0).content ?? "", /nu mai produce alta alerta timp de 10 minute/);
  assert.match(itemAt(sent, 0).content ?? "", /Moment: <t:\d+:f>/);
  await inspect(runtime, { ...spam, author: { id: "alt-membru" } });
  assert.equal(sent.length, 2);
});
