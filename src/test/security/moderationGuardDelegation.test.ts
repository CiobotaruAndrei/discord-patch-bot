import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { createMetrics } from "../../app/health/metrics.js";
import { silentFailures } from "../silentFailures.js";
import { shownText, type TextPerLanguage } from "../../shared/language/botLanguage.js";
import test from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";

import { createPermissionDelegationRuntime } from "../../features/permission-delegation/permissionDelegationRuntime.js";
import { AuditLogEvent } from "discord.js";
import { createModerationGuardGate } from "../../features/permission-delegation/moderationGuardGate.js";
import { MODERATION_GUARD_TYPES } from "../../features/moderation-guard/moderationGuardDecision.js";
import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import { permissionRequestStore } from "./permissionRequestStore.js";
import { isSubscriptionStartStop } from "../../features/subscriptions/commands/subscriptionNotificationHandlers.js";
import { START_STOP_TOGGLE_FIELDS } from "../../features/protection-settings/securityCommandFields.js";
import type { GuildAuditLogRecord } from "../../features/admin-records/auditLogRepository.js";
import type { GuardedDelegationGate } from "../../features/permission-delegation/permissionDelegationContext.js";
import type { SanctionRole } from "../../features/moderation-guard/elevatedRoleSanction.js";
import { itemAt } from "../itemAt.js";

const NOW = Date.parse("2026-08-01T10:00:00.000Z");

function permissions(...values: bigint[]) {
  const set = new Set(values);
  return { has: (value: bigint) => set.has(value), bitfield: values.reduce((mask, value) => mask | value, 0n) };
}

function auditModel(records: GuildAuditLogRecord[]) {
  return {
    create: async (record: GuildAuditLogRecord) => { records.push(record); return record; },
    find: () => ({ sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [] })
  };
}

const guardWithoutApprovals: GuardedDelegationGate = {
  readSituation: async () => ({ guardEnabled: true, raidConfirmed: false }),
  consumeApproval: async () => null
};

function roleUpdateScenario(
  guard: GuardedDelegationGate | undefined,
  reportRaidActor?: (guildId: string, actorId: string, surface: string) => Promise<unknown>,
  options: { databaseDown?: boolean; withoutActor?: boolean; actorId?: string; actorRoles?: readonly SanctionRole[]; keepRolesAfterRemoval?: boolean } = {}
) {
  const reverts: bigint[] = [];
  const audits: GuildAuditLogRecord[] = [];
  const alerts: Array<{ kind: string; body: string }> = [];
  const sanctioned: string[] = [];
  let actorRoles: readonly SanctionRole[] = options.actorRoles ?? [];
  const guild = {
    id: "g1",
    ownerId: "owner-1",
    members: { me: { id: "self-bot" } },
    fetchAuditLogs: async () => ({
      entries: options.withoutActor ? new Map<string, never>() : new Map([["e", {
        id: "audit-1",
        executor: { id: options.actorId ?? "mod-1" },
        target: { id: "role-1" },
        createdTimestamp: NOW,
        changes: [{ key: "permissions", old: "0", new: String(PermissionFlagsBits.BanMembers) }]
      }]])
    })
  };
  const runtime = createPermissionDelegationRuntime({
    metrics: createMetricRecorders(createMetrics()).permissionDelegation,
    rememberPermitted: async () => undefined,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    sanctionContext: async () => ({
      botHighestRolePosition: 100,
      everyoneRoleId: "everyone",
      resolveActor: async () => ({
        roles: actorRoles,
        removeRoles: async (ids: readonly string[]) => {
          sanctioned.push(...ids);
          if (!options.keepRolesAfterRemoval) actorRoles = actorRoles.filter(role => !ids.includes(role.id));
        }
      })
    }),
    GuildModel: { findOne: async () => null, findOneAndUpdate: async () => null, updateOne: async () => ({ modifiedCount: 1 }) },
    GuildAuditLogModel: options.databaseDown
      ? { ...auditModel(audits), create: async () => { throw new Error("Mongo picat"); } }
      : auditModel(audits),
    adminAlert: async (kind: string, _title: TextPerLanguage, body: TextPerLanguage) => { alerts.push({ kind, body: shownText(body) }); },
    now: () => NOW,
    wait: async () => undefined,
    guard: guard ?? guardWithoutApprovals,
    reportRaidActor: reportRaidActor ?? (async () => undefined)
  });
  const previous = { id: "role-1", name: "Moderator", guild, permissions: permissions() };
  const next = {
    id: "role-1",
    name: "Moderator",
    guild,
    permissions: permissions(PermissionFlagsBits.BanMembers),
    setPermissions: async (bits: bigint) => { reverts.push(bits); return undefined; }
  };
  return { runtime, previous, next, reverts, audits, alerts, sanctioned };
}

test("cu moderation-guard oprit, permisiunea acordata nu mai este retrasa automat", async () => {
  const gate = createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => ({ moderationGuardEnabled: false })
  });
  const scenario = roleUpdateScenario(gate);

  await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);

  assert.equal(scenario.reverts.length, 0, "specificatia cere ca retragerea sa nu mai fie un mecanism permanent independent");
  assert.equal(scenario.audits.length, 0);
});

test("cu moderation-guard pornit si fara aprobare, permisiunea este retrasa", async () => {
  const gate = createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => ({ moderationGuardEnabled: true })
  });
  const scenario = roleUpdateScenario(gate);

  await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);

  assert.equal(scenario.reverts.length, 1);
  assert.equal(itemAt(scenario.reverts, 0) & PermissionFlagsBits.BanMembers, 0n, "permisiunea sensibila dispare, restul bitilor raman");
  assert.equal(scenario.audits.at(-1)?.action, "protected-role-permissions-reverted");
});

test("cu moderation-guard pornit si aprobare exacta, permisiunea ramane si aprobarea se consuma", async () => {
  const model = permissionRequestStore();
  const repository = createPermissionRequestRepository(model, silentFailures);
  await repository.create({
    requestId: "req-1", guildId: "g1", type: "permission-grant", requesterId: "mod-1",
    target: "role-1", action: "grant", permissions: ["BanMembers"], reason: "escaladare temporara"
  });
  await repository.resolve("g1", "req-1", "approved", "owner-1", { target: "role-1", action: "grant", permissions: ["BanMembers"] });

  const scenario = roleUpdateScenario(createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: model,
    readGuildSettings: async () => ({ moderationGuardEnabled: true })
  }));

  await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);

  assert.equal(scenario.reverts.length, 0, "o aprobare exacta a ownerului lasa modificarea sa treaca");
  assert.equal(itemAt(model.records, 0).status, "used", "aprobarea este de unica folosinta");
});

test("aprobarea consumata o data nu mai acopera o a doua acordare", async () => {
  let consumed = 0;
  const gate: GuardedDelegationGate = {
    readSituation: async () => ({ guardEnabled: true, raidConfirmed: false }),
    consumeApproval: async () => (consumed++ === 0 ? { _id: "req-1" } : null)
  };
  const first = roleUpdateScenario(gate);
  await first.runtime.handleRoleUpdate(first.previous, first.next);
  const second = roleUpdateScenario(gate);
  await second.runtime.handleRoleUpdate(second.previous, second.next);

  assert.equal(first.reverts.length, 0);
  assert.equal(second.reverts.length, 1, "a doua acordare nu se poate ascunde in spatele aceleiasi aprobari");
});

test("in timpul unui raid confirmat, permisiunea E retrasa si autorul intra in incident (audit, F-30)", async () => {
  const gate = createModerationGuardGate({ failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => ({ moderationGuardEnabled: true }),
    isRaidConfirmed: async () => true
  });
  const escalated: Array<{ actorId: string; surface: string }> = [];
  const scenario = roleUpdateScenario(gate, async (_guildId: string, actorId: string, surface: string) => {
    escalated.push({ actorId, surface });
    return true;
  });

  await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);

  assert.equal(scenario.reverts.length, 1, "poarta nu mai cedeaza in gol: anti-raid nu asculta roleUpdate, deci nimeni nu ar corecta");
  assert.deepEqual(escalated, [{ actorId: "mod-1", surface: "role-permissions" }], "autorul devine participant la incident");
});

test("in raid, escaladarea nu se produce daca autorul nu poate fi identificat (F-30)", async () => {
  const gate = createModerationGuardGate({ failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => ({ moderationGuardEnabled: true }),
    isRaidConfirmed: async () => true
  });
  const escalated: string[] = [];
  const scenario = roleUpdateScenario(gate, async (_guildId: string, actorId: string) => {
    escalated.push(actorId);
    return true;
  }, { withoutActor: true });

  await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);

  assert.deepEqual(escalated, [], "fara actor nu se raporteaza nimeni la intamplare");
});

test("/stop moderation-guard anuleaza aprobarile ramase inainte sa stinga poarta", async () => {
  const model = permissionRequestStore();
  const repository = createPermissionRequestRepository(model, silentFailures);
  await repository.create({ requestId: "a", guildId: "g1", type: "webhook", requesterId: "u1", target: "c", action: "create", reason: "x" });
  await repository.create({ requestId: "b", guildId: "g1", type: "permission-grant", requesterId: "u2", target: "r", action: "grant", reason: "y" });
  await repository.resolve("g1", "b", "approved", "owner-1");
  await repository.create({ requestId: "c", guildId: "g2", type: "webhook", requesterId: "u3", target: "c", action: "create", reason: "z" });

  assert.equal(await repository.countActive("g1"), 2);
  await repository.cancelTypes("g1", MODERATION_GUARD_TYPES);

  assert.deepEqual(model.records.map(record => record.status), ["cancelled", "cancelled", "pending"]);
  assert.equal(await repository.countActive("g1"), 0, "dupa oprire nu mai ramane nicio aprobare care sa poata fi consumata mai tarziu");
  assert.equal(await repository.countActive("g2"), 1, "oprirea pe un server nu atinge alt server");
});

test("orice protectie din START_STOP_TOGGLE_FIELDS este exclusa automat din handlerul de abonamente", () => {
  const subcommands = Object.keys(START_STOP_TOGGLE_FIELDS);
  assert.ok(subcommands.includes("moderation-guard"));
  for (const subcommand of subcommands) {
    const claimed = isSubscriptionStartStop({
      isChatInputCommand: () => true,
      guild: { id: "g1" },
      commandName: "start",
      options: { getSubcommand: () => subcommand }
    });
    assert.equal(claimed, false, `${subcommand} apartine handlerului de securitate, nu celui de abonamente`);
  }
  assert.equal(isSubscriptionStartStop({
    isChatInputCommand: () => true,
    guild: { id: "g1" },
    commandName: "start",
    options: { getSubcommand: () => "updates" }
  }), true, "abonamentele obisnuite raman la handlerul lor");
});

function channelOverwriteScenario(
  guard: GuardedDelegationGate | undefined,
  reportRaidActor?: (guildId: string, actorId: string, surface: string) => Promise<unknown>
) {
  const edits: Array<{ targetId: string; patch: Record<string, boolean | null> }> = [];
  const audits: GuildAuditLogRecord[] = [];
  const guild = {
    id: "g1",
    ownerId: "owner-1",
    fetchAuditLogs: async (options: { type: AuditLogEvent }) => ({
      entries: options.type === AuditLogEvent.ChannelOverwriteUpdate || options.type === AuditLogEvent.ChannelOverwriteCreate
        ? new Map([["e", { id: "audit-2", target: { id: "channel-1" }, executor: { id: "mod-1" }, createdTimestamp: NOW }]])
        : new Map<string, never>()
    })
  };
  const runtime = createPermissionDelegationRuntime({
    metrics: createMetricRecorders(createMetrics()).permissionDelegation,
    rememberPermitted: async () => undefined,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    sanctionContext: async () => ({
      botHighestRolePosition: 100,
      everyoneRoleId: "everyone",
      resolveActor: async () => ({ roles: [], removeRoles: async () => undefined })
    }),
    GuildModel: { findOne: async () => null, findOneAndUpdate: async () => null, updateOne: async () => ({ modifiedCount: 1 }) },
    GuildAuditLogModel: auditModel(audits),
    adminAlert: async () => undefined,
    now: () => NOW,
    wait: async () => undefined,
    guard: guard ?? guardWithoutApprovals,
    reportRaidActor: reportRaidActor ?? (async () => undefined)
  });
  const previous = {
    id: "channel-1",
    guild,
    permissionOverwrites: { cache: new Map([["role-x", { id: "role-x", allow: permissions(), deny: permissions() }]]) }
  };
  const next = {
    id: "channel-1",
    name: "anunturi",
    guild,
    permissionOverwrites: {
      cache: new Map([["role-x", { id: "role-x", allow: permissions(PermissionFlagsBits.ManageWebhooks), deny: permissions() }]]),
      edit: async (targetId: string, patch: Record<string, boolean | null>) => { edits.push({ targetId, patch }); return undefined; }
    }
  };
  return { runtime, previous, next, edits, audits };
}

test("cu moderation-guard oprit, un overwrite de canal cu Manage Webhooks nu mai este retras automat (audit, F-15)", async () => {
  const gate = createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => ({ moderationGuardEnabled: false })
  });
  const scenario = channelOverwriteScenario(gate);

  await scenario.runtime.handleChannelUpdate(scenario.previous, scenario.next);

  assert.deepEqual(scenario.edits, [], "retragerea permanenta a disparut: fara poarta activa nu se modifica nimic");
});

test("cu moderation-guard pornit si fara aprobare, overwrite-ul de canal este retras", async () => {
  const gate = createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => ({ moderationGuardEnabled: true })
  });
  const scenario = channelOverwriteScenario(gate);

  await scenario.runtime.handleChannelUpdate(scenario.previous, scenario.next);

  assert.equal(scenario.edits.length, 1);
  assert.equal(itemAt(scenario.edits, 0).patch.ManageWebhooks, null);
});

test("cu moderation-guard pornit si aprobare exacta, overwrite-ul de canal ramane", async () => {
  const model = permissionRequestStore();
  const repository = createPermissionRequestRepository(model, silentFailures);
  await repository.create({
    requestId: "req-ov", guildId: "g1", type: "permission-grant", requesterId: "mod-1",
    target: "channel-1", action: "grant", permissions: ["Manage Webhooks"], reason: "integrare"
  });
  await repository.resolve("g1", "req-ov", "approved", "owner-1", { target: "channel-1", action: "grant", permissions: ["Manage Webhooks"] });

  const scenario = channelOverwriteScenario(createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: model,
    readGuildSettings: async () => ({ moderationGuardEnabled: true })
  }));

  await scenario.runtime.handleChannelUpdate(scenario.previous, scenario.next);

  assert.deepEqual(scenario.edits, [], "o aprobare exacta acopera si overwrite-urile de canal");
  assert.equal(itemAt(model.records, 0).status, "used");
});

test("in timpul unui raid confirmat, overwrite-ul de canal E retras si autorul intra in incident (audit, F-30)", async () => {
  const gate = createModerationGuardGate({ failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => ({ moderationGuardEnabled: true }),
    isRaidConfirmed: async () => true
  });
  const escalated: string[] = [];
  const scenario = channelOverwriteScenario(gate, async (_guildId: string, _actorId: string, surface: string) => {
    escalated.push(surface);
    return true;
  });

  await scenario.runtime.handleChannelUpdate(scenario.previous, scenario.next);

  assert.equal(scenario.edits.length, 1, "anti-raid nu asculta channelUpdate, deci nimeni nu ar fi corectat");
  assert.deepEqual(escalated, ["channel-overwrite"]);
});

function elevatedRole(id: string, name: string, position: number): SanctionRole {
  return { id, name, position, managed: false, elevated: true };
}

test("acordarea neautorizata retrage si rolurile ridicate ale autorului, nu doar permisiunea beneficiarului (F-16)", async () => {
  const gate = createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => ({ moderationGuardEnabled: true })
  });
  const scenario = roleUpdateScenario(gate, undefined, { actorRoles: [elevatedRole("r-admin", "Admin secund", 40)] });

  await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);

  assert.deepEqual(scenario.sanctioned, ["r-admin"], "autorul compromis nu mai poate repeta acordarea");
  assert.match(scenario.alerts.at(-1)?.body ?? "", /Admin secund/);
});

test("botul nu isi anuleaza propria restaurare a unui rol protejat si nu se sanctioneaza singur, nici in raid", async () => {
  for (const raidConfirmed of [false, true]) {
    const raidActors: string[] = [];
    const scenario = roleUpdateScenario(
      { readSituation: async () => ({ guardEnabled: true, raidConfirmed }), consumeApproval: async () => null },
      async (_guildId, actorId) => { raidActors.push(actorId); },
      { actorId: "self-bot", actorRoles: [elevatedRole("r-bot", "Bot", 90)] }
    );
    await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);
    assert.deepEqual(scenario.reverts, []);
    assert.deepEqual(scenario.sanctioned, []);
    assert.deepEqual(raidActors, []);
  }
});

test("cand rolul autorului supravietuieste retragerii, alerta devine owner-intervention-required (F-16, F-22)", async () => {
  const gate = createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => ({ moderationGuardEnabled: true })
  });
  const scenario = roleUpdateScenario(gate, undefined, {
    actorRoles: [elevatedRole("r-admin", "Admin secund", 40)],
    keepRolesAfterRemoval: true
  });

  await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);

  assert.equal(scenario.alerts.at(-1)?.kind, "security:owner-intervention-required");
  assert.match(scenario.alerts.at(-1)?.body ?? "", /are inca dupa incercarea de eliminare/);
});

test("cand aprobarea nu poate fi citita, permisiunea este retrasa, dar autorul isi pastreaza rolurile", async () => {
  const scenario = roleUpdateScenario(createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: { ...permissionRequestStore(), find: () => { throw new Error("Mongo indisponibil"); } },
    readGuildSettings: async () => ({ moderationGuardEnabled: true })
  }), undefined, { actorRoles: [elevatedRole("r-admin", "Admin secund", 40)] });

  await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);

  assert.equal(scenario.reverts.length, 1);
  assert.deepEqual(scenario.sanctioned, []);
  assert.equal(scenario.alerts.at(-1)?.kind, "security:owner-intervention-required");
  assert.match(scenario.alerts.at(-1)?.body ?? "", /Aprobarea autorului nu a putut fi citita/);
});

test("un rol sensibil care nu poate fi retras nu le lasa pe celelalte si nu scuteste autorul de sanctiune", async () => {
  const scenario = roleUpdateScenario(undefined, undefined, {
    actorRoles: [{ id: "role-mod", name: "Moderator", position: 5, managed: false, elevated: true }]
  });
  const guild = {
    ...scenario.next.guild,
    fetchAuditLogs: async () => ({
      entries: new Map([["e", { id: "audit-2", executor: { id: "mod-1" }, target: { id: "u1" }, createdTimestamp: NOW }]])
    })
  };
  const sensitive = (id: string) => [id, { id, name: id, guild, permissions: permissions(PermissionFlagsBits.BanMembers) }] as const;
  const removed: string[] = [];
  const remove = async (roleId: string) => {
    if (roleId === "peste-bot") throw new Error("Missing Permissions");
    removed.push(roleId);
  };

  await scenario.runtime.handleGuildMemberUpdate(
    { id: "u1", guild, roles: { cache: new Map() } },
    { id: "u1", guild, roles: { cache: new Map([sensitive("peste-bot"), sensitive("sub-bot")]), remove } }
  );

  assert.deepEqual(removed, ["sub-bot"]);
  assert.deepEqual(scenario.sanctioned, ["role-mod"]);
  assert.equal(scenario.audits[0]?.action, "protected-delegation-revert-incomplete");
  assert.equal(scenario.alerts[0]?.kind, "security:owner-intervention-required");
  assert.match(scenario.alerts[0]?.body ?? "", /NU au putut fi anulate: peste-bot/);
});

test("permisiunile care nu pot fi retrase de pe un rol sunt raportate, iar autorul este sanctionat", async () => {
  const scenario = roleUpdateScenario(undefined, undefined, {
    actorRoles: [{ id: "role-mod", name: "Moderator", position: 5, managed: false, elevated: true }]
  });
  scenario.next.setPermissions = async () => { throw new Error("Missing Permissions"); };

  await scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next);

  assert.deepEqual(scenario.sanctioned, ["role-mod"]);
  assert.match(scenario.alerts[0]?.body ?? "", /permisiuni ramase: .*NU au putut fi anulate/);
});

test("cand starea protectiei nu poate fi citita, acordarea este semnalata ca neverificata, nu trecuta drept permisa", async () => {
  const gate = createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: permissionRequestStore(),
    readGuildSettings: async () => { throw new Error("Mongo indisponibil"); }
  });
  const scenario = roleUpdateScenario(gate);

  await assert.rejects(scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next), /au ramas neverificate/);
  assert.deepEqual(scenario.reverts, []);
});

async function availableMember(addedRoleIds: readonly string[]) {
  const scenario = roleUpdateScenario(undefined);
  const guild = {
    ...scenario.next.guild,
    fetchAuditLogs: async () => ({
      entries: new Map([["e", {
        id: "audit-3", executor: { id: "mod-1" }, target: { id: "u1" }, createdTimestamp: NOW,
        changes: [{ key: "$add", new: addedRoleIds.map(id => ({ id, name: id })) }]
      }]])
    })
  };
  const sensitive = (id: string) => [id, { id, name: id, guild, permissions: permissions(PermissionFlagsBits.BanMembers) }] as const;
  const removed: string[] = [];
  await scenario.runtime.handleGuildMemberAvailable({
    id: "u1", guild,
    roles: { cache: new Map([sensitive("vechi"), sensitive("nou")]), remove: async (id: string) => { removed.push(id); } }
  });
  return { removed, alerts: scenario.alerts };
}

test("un membru necunoscut din cache pierde doar rolul sensibil primit acum, nu si pe cel avut dinainte", async () => {
  assert.deepEqual((await availableMember(["nou"])).removed, ["nou"]);
});

test("un moderator necunoscut din cache, caruia nu i s-a dat nimic sensibil acum, ramane neatins", async () => {
  const outcome = await availableMember(["rol-simplu"]);
  assert.deepEqual([outcome.removed, outcome.alerts], [[], []]);
});

test("daca jurnalul nu poate fi scris, ownerul primeste totusi alerta despre permisiunea retrasa", async () => {
  const scenario = roleUpdateScenario(undefined, undefined, { databaseDown: true });

  await assert.rejects(scenario.runtime.handleRoleUpdate(scenario.previous, scenario.next), /Mongo picat/);

  assert.equal(scenario.reverts.length, 1);
  assert.equal(scenario.alerts.length, 1, "esecul jurnalului ramane raportat, dar nu opreste alerta");
});

test("moderationGuardGate marcheaza unavailable la eroare de citire setari", async () => {
  const gate = createModerationGuardGate({
    isRaidConfirmed: async () => false,
    failures: silentFailures,
    PermissionRequestModel: {
      find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }),
      findOne: () => ({ lean: async () => null }),
      updateOne: async () => ({ modifiedCount: 0 }),
      updateMany: async () => ({ modifiedCount: 0 })
    },
    readGuildSettings: async () => { throw new Error("mongo timeout"); }
  });
  const situation = await gate.readSituation("g1");
  assert.equal(situation.guardEnabled, false);
  assert.equal(situation.unavailable, true);
});
