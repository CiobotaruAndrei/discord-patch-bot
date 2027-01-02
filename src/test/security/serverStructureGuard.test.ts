import { silentFailures } from "../silentFailures.js";
import { handledChangesInMemory } from "./handledChangesInMemory.js";
import { createObservedStructureChanges } from "../../app/runtime/observedStructureChanges.js";
import { authorId, authoredBy } from "./authoredBy.js";
import test from "node:test";
import { ignoredPermittedChanges } from "../permittedChangesStub.js";
import assert from "node:assert/strict";

import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import { createServerStructureGuardRuntime } from "../../features/server-structure/serverStructureGuardRuntime.js";
import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import { permissionRequestStore } from "./permissionRequestStore.js";
import { moduleContext } from "../moduleContextStub.js";
import { emptyResourceSnapshot } from "./emptySnapshotFixtures.js";
import { batchTarget } from "../../features/moderation-guard/permissionRequestTypes.js";
import type { ServerStructureGuardDeps, StructureGuardGuild } from "../../features/server-structure/serverStructureGuardRuntime.js";
import { adaptStructureGuardGuild } from "../../app/runtime/serverStructureGuildAdapter.js";
import { antiRaidEvents } from "../../app/lifecycle/gatewayEvents/antiRaidEvents.js";
import { createGuildEventFeed } from "../../app/lifecycle/guildEventFeed.js";
import { createIncomingMessageFeed } from "../../app/lifecycle/incomingMessageFeed.js";
import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";
import { itemAt } from "../itemAt.js";

const permissions = { has: () => false };

const NOW = Date.parse("2026-08-02T13:00:00.000Z");

const SNAPSHOT = { ...emptyResourceSnapshot(), name: "anunturi", channelType: 0 };

function harness(options: {
  guardEnabled?: boolean;
  raidConfirmed?: boolean;
  actorId?: string | null;
  ownerId?: string | null;
  approvals?: ReturnType<typeof permissionRequestStore>;
  live?: readonly string[];
  removeFails?: boolean;
  removeLeavesResource?: boolean;
  recreateFails?: boolean;
  recreateUnconfirmed?: boolean;
  protectedIds?: readonly string[];
  settingsUnavailable?: boolean;
} = {}) {
  const logs: string[] = [];
  const signals: Array<{ guildId: string; resourceId: string }> = [];
  const signalledAt: number[] = [];
  const removedRoles: string[] = [];
  const published: string[] = [];
  const remembered: string[][] = [];
  const audits: Array<{ action: string; details: string }> = [];
  const approvals = options.approvals ?? permissionRequestStore();
  const requests = createPermissionRequestRepository(approvals, silentFailures);

  const deps: ServerStructureGuardDeps = {
    reportRaidActor: async () => undefined,
    retrySanctionLater: async () => undefined,
    retryRefillLater: () => undefined,
    gate: {
      readSituation: async () => ({
        guardEnabled: options.guardEnabled ?? true,
        raidConfirmed: options.raidConfirmed ?? false,
        unavailable: options.settingsUnavailable ?? false
      }),
      consumeApproval: (guildId, actorId, resourceId, action) =>
        requests.consume(guildId, "server-structure", actorId, { target: resourceId, action }, new Date(NOW))
    },
    publish: async (_guildId, message) => { published.push(message); },
    recordAudit: async (_guildId, entry) => { audits.push({ action: entry.action, details: entry.details }); },
    signalAntiRaid: async (guildId, resourceId, { at }) => { signals.push({ guildId, resourceId }); signalledAt.push(at); },
    isProtectedResource: async (_guildId, resourceId) => options.protectedIds?.includes(resourceId) ?? false,
    rememberRecreated: async (...entry) => { remembered.push(entry); },
    logger: (_level, _scope, message) => { logs.push(message); }
  };

  const live = new Set<string>(options.live ?? []);
  const removedResources: string[] = [];
  const recreated: Array<{ kind: string; name: string }> = [];

  const guild = moduleContext<StructureGuardGuild>({
    id: "g1",
    ownerId: options.ownerId === undefined ? "owner-1" : options.ownerId,
    botHighestRolePosition: 10,
    everyoneRoleId: "everyone",
    changedAt: NOW - 8_000,
    findStructureActor: async () => authoredBy(options.actorId === undefined ? "mod-1" : options.actorId),
    resolveActor: async () => ({
      roles: [{ id: "role-mod", name: "Moderator", position: 5, managed: false, elevated: true }],
      removeRoles: async (ids: readonly string[]) => { removedRoles.push(...ids); }
    }),
    removeCreatedResource: async (_kind: string, resourceId: string) => {
      if (options.removeFails) return false;
      removedResources.push(resourceId);
      if (!options.removeLeavesResource) live.delete(resourceId);
      return true;
    },
    recreateDeletedResource: async (kind: string, snapshot: { name: string }) => {
      if (options.recreateFails) return null;
      recreated.push({ kind, name: snapshot.name });
      const id = `recreat-${recreated.length}`;
      if (!options.recreateUnconfirmed) live.add(id);
      return id;
    },
    resourceExists: async (_kind: string, resourceId: string) => live.has(resourceId)
  });

  return {
    runtime: createServerStructureGuardRuntime(deps), guild, signals, signalledAt, removedRoles, published, audits, approvals,
    removedResources, recreated, live, remembered, logs
  };
}

async function structureApproval(action: string, target: string) {
  const model = permissionRequestStore();
  const repository = createPermissionRequestRepository(model, silentFailures);
  await repository.create({
    requestId: "req-1", guildId: "g1", type: "server-structure", requesterId: "mod-1",
    target, action, reason: "reorganizare planificata"
  }, new Date(NOW - 60_000));
  await repository.resolve("g1", "req-1", "approved", "owner-1", { target, action }, new Date(NOW - 60_000));
  return model;
}

test("ownerul creeaza un canal: nu se semnaleaza anti-raid si nu se sanctioneaza nimic", async () => {
  const setup = harness({ actorId: "owner-1" });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-1");

  assert.equal(outcome.kind, "allowed-owner");
  assert.deepEqual(setup.signals, [], "o operatiune legitima a ownerului nu mai poate declansa fals un raid");
  assert.deepEqual(setup.removedRoles, []);
});

test("o aprobare server-structure exacta lasa modificarea sa treaca fara semnal anti-raid", async () => {
  const approvals = await structureApproval("delete", "chan-9");
  const setup = harness({ approvals });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelDelete", "chan-9");

  assert.equal(outcome.kind, "allowed-approval");
  assert.deepEqual(setup.signals, [], "operatiunea aprobata nu alimenteaza detectorul de raid");
  assert.equal(itemAt(approvals.records, 0).status, "used", "aprobarea este de unica folosinta");
});

test("evenimentele Discord spun protectiei structurii care roluri sunt gestionate de integrari", async () => {
  const { client, emit } = recordingLifecycleClient();
  const seen: Array<[string, boolean | undefined]> = [];
  antiRaidEvents(moduleContext<Parameters<typeof antiRaidEvents>[0]>({ noteStructureChange: () => undefined }), {
    handleStructureChange: async (_guild, _kind, resourceId, _snapshot, managed) => {
      seen.push([resourceId, managed]);
      return { kind: "allowed-owner" };
    },
    reviewMissedChange: async () => ({ kind: "allowed-owner" })
  }, createOwnStructureChanges(), ignoredPermittedChanges, createObservedStructureChanges(), handledChangesInMemory()).register({
    guildEvents: createGuildEventFeed(client), messages: createIncomingMessageFeed(client), logger: () => undefined, adminAlert: async () => undefined,
    security: { runtimeErrored: () => undefined, threatDeleted: () => undefined, threatDeleteFailed: () => undefined, botAddBlocked: () => undefined },
    errorMessage: String, errorDetail: String, track: async (_label, work) => work
  });
  const guild = { id: "g1" };
  const integrationRole = { id: "rol-bot", guild, permissions, managed: true };
  await emit("roleCreate", integrationRole);
  await emit("roleDelete", integrationRole);
  await emit("roleCreate", { id: "rol-om", guild, permissions });
  assert.deepEqual(seen, [["rol-bot", true], ["rol-bot", true], ["rol-om", false]]);
});

for (const kind of ["roleCreate", "roleDelete"] as const) {
  test(`rolul unui bot, ${kind === "roleCreate" ? "creat de Discord la adaugarea botului" : "sters de Discord la eliminarea lui"}, nu este tratat ca modificare de structura`, async () => {
    for (const raidConfirmed of [false, true]) {
      const approvals = await structureApproval(kind === "roleCreate" ? "create" : "delete", "rol-bot");
      const setup = harness({ approvals, raidConfirmed, live: ["rol-bot"] });

      const outcome = await setup.runtime.handleStructureChange(setup.guild, kind, "rol-bot", SNAPSHOT, true);

      assert.deepEqual(outcome, { kind: "integration-role", actorId: "mod-1" });
      assert.deepEqual(setup.removedRoles, [], "cine a adaugat sau a dat afara botul isi pastreaza rolurile");
      assert.deepEqual([...setup.removedResources, ...setup.recreated], []);
      assert.deepEqual(setup.published, []);
      assert.equal(itemAt(approvals.records, 0).status, "approved", "aprobarea de structura nu este consumata");
      assert.equal(setup.signals.length, 1, "anti-raid il numara in continuare");
    }
  });
}

test("o aprobare pentru alta resursa nu acopera modificarea", async () => {
  const approvals = await structureApproval("delete", "chan-9");
  const setup = harness({ approvals });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelDelete", "chan-7");

  assert.equal(outcome.kind, "sanctioned");
  assert.deepEqual(setup.signals, [{ guildId: "g1", resourceId: "chan-7" }]);
  assert.deepEqual(setup.signalledAt, [NOW - 8_000], "anti-raid numara dupa momentul schimbarii, nu dupa cat a durat aflarea autorului");
  assert.equal(itemAt(approvals.records, 0).status, "approved", "aprobarea pentru alta resursa ramane neconsumata");
});

test("o aprobare pentru alta actiune nu acopera modificarea", async () => {
  const approvals = await structureApproval("create", "chan-9");
  const setup = harness({ approvals });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelDelete", "chan-9");

  assert.equal(outcome.kind, "sanctioned");
  assert.equal(itemAt(approvals.records, 0).status, "approved");
});

test("modificare neaprobata cu poarta activa: semnal anti-raid PLUS sanctiunea moderation-guard", async () => {
  const setup = harness();

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "roleDelete", "role-7", SNAPSHOT);

  assert.equal(outcome.kind, "sanctioned");
  assert.deepEqual(setup.signals, [{ guildId: "g1", resourceId: "role-7" }], "sub pragul de raid semnalul ramane, ca detectorul sa poata acumula");
  assert.deepEqual(setup.removedRoles, ["role-mod"]);
  assert.match(setup.audits[0]?.action ?? "", /^server-structure-unapproved/);
  assert.match(setup.published[0] ?? "", /rol sters/);
});

test("cu moderation-guard oprit, comportamentul de dinainte ramane: doar semnal anti-raid", async () => {
  const setup = harness({ guardEnabled: false });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-2");

  assert.equal(outcome.kind, "signalled");
  assert.deepEqual(setup.signals, [{ guildId: "g1", resourceId: "chan-2" }]);
  assert.deepEqual(setup.removedRoles, [], "fara poarta activa nu se sanctioneaza nimeni");
});

test("in timpul unui raid confirmat, decizia ramane la anti-raid", async () => {
  const setup = harness({ raidConfirmed: true });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelDelete", "chan-3");

  assert.equal(outcome.kind, "signalled");
  assert.deepEqual(setup.signals, [{ guildId: "g1", resourceId: "chan-3" }]);
  assert.deepEqual(setup.removedRoles, [], "anti-raid aplica singur sanctiunile in incident");
});

test("cand autorul nu poate fi identificat, semnalul pleaca dar nu se sanctioneaza nimeni", async () => {
  const setup = harness({ actorId: null });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "roleCreate", "role-9");

  assert.equal(outcome.kind, "signalled");
  assert.deepEqual(setup.signals, [{ guildId: "g1", resourceId: "role-9" }]);
  assert.deepEqual(setup.removedRoles, []);
});

function auditGuild(entriesByType: Record<number, Array<{ executor: string; target: string; at: number }>>, attempts: number[] = []) {
  return moduleContext<object>({
    id: "g1",
    ownerId: "owner-1",
    fetchAuditLogs: async (options: { type?: number }) => {
      attempts.push(options?.type ?? -1);
      const rows = entriesByType[options?.type ?? -1] ?? [];
      return {
        entries: new Map(rows.map((row, index) => [String(index), {
          executor: { id: row.executor },
          target: { id: row.target },
          createdTimestamp: row.at
        }]))
      };
    }
  });
}

test("cautarea autorului filtreaza dupa tipul evenimentului, nu ia orice actiune pe aceeasi resursa", async () => {
  const attempts: number[] = [];
  const guild = adaptStructureGuardGuild(auditGuild({
    12: [{ executor: "vinovat", target: "chan-1", at: NOW }],
    11: [{ executor: "nevinovat", target: "chan-1", at: NOW }]
  }, attempts), "g1", createOwnStructureChanges(), silentFailures, NOW, async () => undefined);

  const actor = await authorId(guild.findStructureActor("channelDelete", "chan-1"));

  assert.equal(actor, "vinovat", "un update pe acelasi canal nu poate fi confundat cu stergerea lui");
  assert.deepEqual([...new Set(attempts)], [12], "se interogheaza doar evenimentul de stergere de canal");
});

test("cautarea autorului reincearca daca intrarea din Audit Log nu e inca vizibila", async () => {
  const attempts: number[] = [];
  let calls = 0;
  const guild = adaptStructureGuardGuild(moduleContext<object>({
    id: "g1",
    ownerId: "owner-1",
    fetchAuditLogs: async (options: { type?: number }) => {
      attempts.push(options?.type ?? -1);
      calls += 1;
      if (calls < 3) return { entries: new Map<string, never>() };
      return {
        entries: new Map([["e", { executor: { id: "intarziat" }, target: { id: "role-1" }, createdTimestamp: NOW }]])
      };
    }
  }), "g1", createOwnStructureChanges(), silentFailures, NOW, async () => undefined);

  const actor = await authorId(guild.findStructureActor("roleDelete", "role-1"));

  assert.equal(actor, "intarziat", "evenimentul de gateway poate sosi inaintea intrarii din Audit Log");
  assert.equal(attempts.length, 3, "se reincearca de trei ori, apoi se renunta");
});

test("dupa toate reincercarile fara rezultat, autorul ramane necunoscut", async () => {
  const guild = adaptStructureGuardGuild(auditGuild({}), "g1", createOwnStructureChanges(), silentFailures, NOW, async () => undefined);

  assert.equal(await authorId(guild.findStructureActor("channelCreate", "chan-9")), null);
});

test("o intrare mai veche decat fereastra de corelare nu este atribuita", async () => {
  const guild = adaptStructureGuardGuild(auditGuild({
    10: [{ executor: "vechi", target: "chan-1", at: NOW - 120_000 }]
  }), "g1", createOwnStructureChanges(), silentFailures, NOW, async () => undefined);

  assert.equal(await authorId(guild.findStructureActor("channelCreate", "chan-1")), null);
});

test("un canal creat fara aprobare este sters, nu doar semnalat (F-14)", async () => {
  const setup = harness({ live: ["chan-nou"] });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-nou");

  assert.equal(outcome.kind, "sanctioned");
  assert.deepEqual(setup.removedResources, ["chan-nou"], "o resursa creata malitios nu are voie sa ramana activa dupa sanctionarea autorului");
  assert.equal(outcome.kind === "sanctioned" && outcome.rollback.verified, true, "absenta resursei se confirma, nu se presupune");
  assert.match(setup.published[0] ?? "", /a fost stearsa si absenta ei e confirmata/);
});

test("un canal sters fara aprobare este recreat din snapshot (F-14)", async () => {
  const setup = harness();

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelDelete", "chan-vechi", SNAPSHOT);

  assert.deepEqual(setup.recreated, [{ kind: "channelDelete", name: "anunturi" }]);
  assert.equal(outcome.kind === "sanctioned" && outcome.rollback.recreatedId, "recreat-1");
  assert.equal(outcome.kind === "sanctioned" && outcome.rollback.verified, true);
  assert.match(setup.published[0] ?? "", /a fost recreata/);
});

test("stergerea resursei create raporteaza esec daca resursa ramane vizibila (F-14)", async () => {
  const setup = harness({ live: ["chan-nou"], removeLeavesResource: true });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-nou");

  assert.equal(outcome.kind === "sanctioned" && outcome.rollback.verified, false, "un apel de stergere care raporteaza succes nu inseamna ca resursa a disparut");
  assert.match(setup.published[0] ?? "", /Revenire incompleta/);
  assert.match(setup.audits[0]?.details ?? "", /neconfirmata/);
});

test("fara snapshot, recrearea nu se incearca si mesajul spune de ce (F-14)", async () => {
  const setup = harness();

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "roleDelete", "role-7", null);

  assert.deepEqual(setup.recreated, []);
  assert.equal(outcome.kind === "sanctioned" && outcome.rollback.attempted, false);
  assert.match(setup.published[0] ?? "", /Revenire neincercata/);
});

test("recrearea esuata nu e raportata ca revenire reusita (F-14)", async () => {
  const setup = harness({ recreateFails: true });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "roleDelete", "role-7", SNAPSHOT);

  assert.equal(outcome.kind === "sanctioned" && outcome.rollback.reverted, false);
  assert.match(setup.published[0] ?? "", /Revenire incompleta/);
});

test("cand autorul e necunoscut, structura se repara oricum (F-14)", async () => {
  const setup = harness({ actorId: null, live: ["chan-nou"] });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-nou");

  assert.equal(outcome.kind, "signalled");
  assert.deepEqual(setup.removedResources, ["chan-nou"], "o modificare neautorizata ramane neautorizata si cand Audit Log nu da autorul");
  assert.deepEqual(setup.removedRoles, [], "fara autor identificat nu se sanctioneaza nimeni");
  assert.equal(setup.published.length, 1, "ownerul afla de ce i-a disparut canalul");
  assert.match(itemAt(setup.published, 0), /Audit Log nu a aratat autorul/);
  assert.match(itemAt(setup.published, 0), /canal creat `chan-nou`/);
  assert.match(itemAt(setup.published, 0), /a fost stearsa si absenta ei e confirmata/);
  assert.deepEqual(setup.audits.map(entry => entry.action), ["server-structure-unknown-actor-reverted"]);
});

test("in raid confirmat structura se corecteaza imediat, dar fara sanctiune (F-30)", async () => {
  const setup = harness({ raidConfirmed: true, live: ["chan-nou"] });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-nou");

  assert.equal(outcome.kind, "signalled");
  assert.deepEqual(setup.removedResources, ["chan-nou"], "corectia se face inaintea escaladarii, nu abia la recovery");
  assert.deepEqual(setup.removedRoles, [], "sanctionarea autorului ramane la anti-raid, ca sa nu se dubleze");
  assert.equal(outcome.kind === "signalled" && outcome.rollback?.verified, true);
});

test("cu moderation-guard oprit nu se repara nimic (F-14)", async () => {
  const setup = harness({ guardEnabled: false, live: ["chan-nou"] });

  await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-nou");

  assert.deepEqual(setup.removedResources, [], "poarta oprita inseamna observare, nu interventie");
});

test("adapterul de productie chiar sterge resursa creata si o recreeaza pe cea stearsa (F-14)", async () => {
  const deleted: string[] = [];
  const createdChannels: Array<Record<string, unknown>> = [];
  const createdRoles: Array<Record<string, unknown>> = [];
  const channels = new Map<string, unknown>([["chan-nou", { delete: async (reason: string) => { deleted.push(`chan-nou:${reason}`); } }]]);

  const guild = adaptStructureGuardGuild(moduleContext<object>({
    id: "g1",
    ownerId: "owner-1",
    channels: {
      cache: { get: (id: string) => channels.get(id) },
      create: async (payload: Record<string, unknown>) => { createdChannels.push(payload); return { id: "chan-recreat" }; }
    },
    roles: {
      everyone: { id: "everyone" },
      cache: { get: () => undefined },
      create: async (payload: Record<string, unknown>) => { createdRoles.push(payload); return { id: "role-recreat" }; }
    }
  }), "g1", createOwnStructureChanges(), silentFailures, NOW, async () => undefined);

  assert.equal(await guild.removeCreatedResource("channelCreate", "chan-nou", "fara aprobare"), true);
  assert.deepEqual(deleted, ["chan-nou:fara aprobare"], "portul de revenire trebuie sa ajunga la stergerea reala, nu doar sa raporteze succes");
  assert.equal(await guild.resourceExists("channelCreate", "chan-nou"), true, "verificarea citeste starea reala, nu rezultatul apelului");

  assert.equal(await guild.recreateDeletedResource("channelDelete", SNAPSHOT), "chan-recreat");
  assert.equal(createdChannels[0]?.name, "anunturi");
  assert.equal(await guild.recreateDeletedResource("roleDelete", { ...SNAPSHOT, name: "Staff", channelType: null }), "role-recreat");
  assert.equal(createdRoles[0]?.name, "Staff", "un rol sters nu are voie sa fie recreat ca si canal");
});

test("fara permisiunea de a sterge, revenirea raporteaza esec in loc sa arunce (F-14)", async () => {
  const guild = adaptStructureGuardGuild(moduleContext<object>({
    id: "g1",
    ownerId: "owner-1",
    channels: { cache: { get: () => ({}) } },
    roles: { everyone: { id: "everyone" }, cache: { get: () => undefined } }
  }), "g1", createOwnStructureChanges(), silentFailures, NOW, async () => undefined);

  assert.equal(await guild.removeCreatedResource("channelCreate", "chan-nou", "fara aprobare"), false);
  assert.equal(await guild.recreateDeletedResource("channelDelete", SNAPSHOT), null);
});

async function batchApproval(action: string, resourceKind: string, amount: number) {
  const model = permissionRequestStore();
  const repository = createPermissionRequestRepository(model, silentFailures);
  const target = batchTarget(resourceKind);
  await repository.create({
    requestId: "req-lot", guildId: "g1", type: "server-structure", requesterId: "mod-1",
    target, action, amount, reason: "reorganizare planificata"
  }, new Date(NOW - 60_000));
  await repository.resolve("g1", "req-lot", "approved", "owner-1", { target, action, amount }, new Date(NOW - 60_000));
  return model;
}

function batchHarness(approvals: ReturnType<typeof permissionRequestStore>) {
  const setup = harness({ approvals, live: [] });
  const requests = createPermissionRequestRepository(approvals, silentFailures);
  const consumeWithBatch = async (guildId: string, actorId: string, resourceId: string, action: string, resourceKind: string) => {
    const exact = await requests
      .consume(guildId, "server-structure", actorId, { target: resourceId, action }, new Date(NOW))
      .catch(() => null);
    return exact ?? requests
      .consume(guildId, "server-structure", actorId, { target: batchTarget(resourceKind), action, resourceKind }, new Date(NOW));
  };
  return { setup, consumeWithBatch };
}

test("o aprobare de lot acopera mai multe resurse, nu se epuizeaza la primul eveniment (F-49)", async () => {
  const approvals = await batchApproval("create", "channel", 3);
  const requests = createPermissionRequestRepository(approvals, silentFailures);

  for (const resourceId of ["chan-1", "chan-2", "chan-3"]) {
    const claimed = await requests.consume("g1", "server-structure", "mod-1",
      { target: batchTarget("channel"), action: "create", resourceKind: "channel" }, new Date(NOW));
    assert.ok(claimed, `evenimentul pentru ${resourceId} trebuie acoperit de lot`);
  }

  assert.equal(itemAt(approvals.records, 0).status, "used", "dupa a treia operatiune lotul e consumat complet");
});

test("lotul se epuizeaza exact la cantitatea aprobata (F-49)", async () => {
  const approvals = await batchApproval("create", "channel", 2);
  const requests = createPermissionRequestRepository(approvals, silentFailures);

  await requests.consume("g1", "server-structure", "mod-1", { target: batchTarget("channel"), action: "create", resourceKind: "channel" }, new Date(NOW));
  await requests.consume("g1", "server-structure", "mod-1", { target: batchTarget("channel"), action: "create", resourceKind: "channel" }, new Date(NOW));
  const third = await requests.consume("g1", "server-structure", "mod-1", { target: batchTarget("channel"), action: "create", resourceKind: "channel" }, new Date(NOW));

  assert.equal(third, null, "a treia operatiune depaseste cantitatea aprobata");
});

test("un lot pe canale nu acopera operatiuni pe roluri (F-49)", async () => {
  const approvals = await batchApproval("create", "channel", 5);
  const requests = createPermissionRequestRepository(approvals, silentFailures);

  const claimed = await requests.consume("g1", "server-structure", "mod-1",
    { target: batchTarget("role"), action: "create", resourceKind: "role" }, new Date(NOW));

  assert.equal(claimed, null, "tipul de resursa face parte din scope, altfel un lot de canale ar acoperi si crearea de roluri");
});

test("un lot de creare nu acopera stergeri (F-49)", async () => {
  const approvals = await batchApproval("create", "channel", 5);
  const requests = createPermissionRequestRepository(approvals, silentFailures);

  const claimed = await requests.consume("g1", "server-structure", "mod-1",
    { target: batchTarget("channel"), action: "delete", resourceKind: "channel" }, new Date(NOW));

  assert.equal(claimed, null);
});

test("decrementul lotului e vizibil intre operatiuni, nu doar la final (F-49)", async () => {
  const approvals = await batchApproval("delete", "role", 3);
  const requests = createPermissionRequestRepository(approvals, silentFailures);

  await requests.consume("g1", "server-structure", "mod-1", { target: batchTarget("role"), action: "delete", resourceKind: "role" }, new Date(NOW));
  const afterOne = itemAt(approvals.records, 0).remainingAmount;
  await requests.consume("g1", "server-structure", "mod-1", { target: batchTarget("role"), action: "delete", resourceKind: "role" }, new Date(NOW));

  assert.equal(afterOne, 2, "fara decrement persistat, o repornire ar reda lotului cantitatea initiala");
  assert.equal(itemAt(approvals.records, 0).remainingAmount, 1);
  assert.equal(itemAt(approvals.records, 0).status, "approved", "lotul ramane activ cat timp mai are capacitate");
});

test("in runtime, o aprobare exacta e preferata lotului (F-49)", async () => {
  const approvals = await batchApproval("delete", "channel", 2);
  const repository = createPermissionRequestRepository(approvals, silentFailures);
  await repository.create({
    requestId: "req-exact", guildId: "g1", type: "server-structure", requesterId: "mod-1",
    target: "chan-9", action: "delete", reason: "canal anume"
  }, new Date(NOW - 60_000));
  await repository.resolve("g1", "req-exact", "approved", "owner-1", { target: "chan-9", action: "delete" }, new Date(NOW - 60_000));

  const { consumeWithBatch } = batchHarness(approvals);
  const claimed = await consumeWithBatch("g1", "mod-1", "chan-9", "delete", "channel");

  assert.equal(claimed?._id, "req-exact", "aprobarea punctuala se consuma prima, ca lotul sa ramana pentru restul resurselor");
  assert.equal(approvals.records.find(record => record._id === "req-lot")?.remainingAmount, 2, "lotul ramane neatins");
});

test("doi executanti concurenti pe ultima unitate inchid lotul ca used, nu il lasa activ (review PR #989)", async () => {
  const approvals = await batchApproval("create", "channel", 2);
  const requests = createPermissionRequestRepository(approvals, silentFailures);
  const attempt = () => requests.consume("g1", "server-structure", "mod-1",
    { target: batchTarget("channel"), action: "create", resourceKind: "channel" }, new Date(NOW));

  const [first, second] = await Promise.all([attempt(), attempt()]);

  assert.ok(first && second, "ambele operatiuni incap in cantitatea aprobata");
  assert.equal(itemAt(approvals.records, 0).remainingAmount, 0);
  assert.equal(itemAt(approvals.records, 0).status, "used",
    "un lot ajuns la zero dar ramas approved ar fi listat ca activ si ar expira in loc sa se inchida");
});

test("lotul epuizat sub concurenta nu mai poate fi consumat (review PR #989)", async () => {
  const approvals = await batchApproval("create", "channel", 2);
  const requests = createPermissionRequestRepository(approvals, silentFailures);
  const attempt = () => requests.consume("g1", "server-structure", "mod-1",
    { target: batchTarget("channel"), action: "create", resourceKind: "channel" }, new Date(NOW));

  await Promise.all([attempt(), attempt()]);
  const third = await attempt();

  assert.equal(third, null);
});

test("o eroare la cautarea aprobarii exacte nu consuma lotul (review PR #989)", async () => {
  const approvals = await batchApproval("delete", "channel", 3);
  const requests = createPermissionRequestRepository(approvals, silentFailures);
  const consumeWithBatch = async (resourceId: string) => {
    const exact = await requests.consume("g1", "server-structure", "mod-1", { target: resourceId, action: "delete" }, new Date(NOW));
    return exact ?? requests.consume("g1", "server-structure", "mod-1",
      { target: batchTarget("channel"), action: "delete", resourceKind: "channel" }, new Date(NOW));
  };

  const broken = moduleContext<typeof requests>({
    consume: async () => { throw new Error("Mongo indisponibil"); }
  });
  await assert.rejects(
    () => broken.consume("g1", "server-structure", "mod-1", { target: "chan-1", action: "delete" }, new Date(NOW)),
    /Mongo indisponibil/,
    "o eroare tranzitorie trebuie sa se propage, nu sa arate ca lipsa de aprobare"
  );

  assert.ok(await consumeWithBatch("chan-1"), "pe calea sanatoasa lotul acopera evenimentul");
  assert.equal(itemAt(approvals.records, 0).remainingAmount, 2, "lotul scade o singura unitate per eveniment");
});

test("cand aprobarea nu poate fi citita, modificarea este anulata fara sanctiune", async () => {
  const setup = harness({ live: ["chan-1"], approvals: { ...permissionRequestStore(), find: () => { throw new Error("Mongo indisponibil"); } } });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-1");

  assert.equal(outcome.kind, "approval-unreadable");
  assert.deepEqual(setup.removedResources, ["chan-1"]);
  assert.deepEqual(setup.removedRoles, []);
  assert.match(setup.published[0] ?? "", /nu a putut fi verificata/);
});

test("stergerea unei resurse protejate ramane la protectia ei: nu se recreeaza de doua ori si nu cere a doua aprobare", async () => {
  const setup = harness({ protectedIds: ["chan-7"] });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelDelete", "chan-7", SNAPSHOT);

  assert.deepEqual(outcome, { kind: "protected-resource" });
  assert.deepEqual([setup.recreated, setup.removedRoles, setup.signals, setup.published], [[], [], [], []]);
});

test("in raid, stergerea unei resurse protejate ramane la protectia ei, care o semnaleaza si o verifica", async () => {
  const setup = harness({ protectedIds: ["chan-7"], raidConfirmed: true });

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelDelete", "chan-7", SNAPSHOT);

  assert.equal(outcome.kind, "protected-resource");
  assert.deepEqual([setup.signals, setup.recreated], [[], []]);
});

test("canalul recreat de protectie este notat pentru planul de restaurare", async () => {
  const setup = harness({ raidConfirmed: true });

  await setup.runtime.handleStructureChange(setup.guild, "channelDelete", "chan-7", SNAPSHOT);

  assert.deepEqual(setup.remembered, [["g1", "chan-7", "recreat-1"]]);
});

test("o modificare de structura neverificata fiindca setarile nu pot fi citite ramane in log", async () => {
  const setup = harness({ settingsUnavailable: true, live: ["chan-1"] });
  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-1");
  assert.deepEqual(outcome, { kind: "guard-unavailable" });
  assert.equal(setup.logs.length, 1);
  assert.match(itemAt(setup.logs, 0), /nu a fost verificata/);
});

test("fara acces la Audit Log, botul isi recunoaste propria stergere si propria recreare, deci nu intra in bucla", async () => {
  let recreations = 0;
  const cache = new Map<string, unknown>([["chan-bucla", { delete: async () => { cache.delete("chan-bucla"); } }]]);
  const raw = moduleContext<object>({
    id: "g1",
    ownerId: "owner-1",
    members: { me: { id: "bot-1" } },
    channels: {
      cache: { get: (id: string) => cache.get(id) },
      create: async () => {
        recreations += 1;
        cache.set("chan-bucla-2", {});
        return { id: "chan-bucla-2" };
      }
    },
    roles: { everyone: { id: "everyone" }, cache: { get: () => undefined } }
  });
  const ownChanges = createOwnStructureChanges();
  const event = () => {
    const adapted = adaptStructureGuardGuild(raw, "g1", ownChanges, silentFailures, NOW, async () => undefined);
    return adapted;
  };
  const { runtime, published } = harness();

  await runtime.handleStructureChange(event(), "channelCreate", "chan-bucla");
  const ownDeletion = await runtime.handleStructureChange(event(), "channelDelete", "chan-bucla", SNAPSHOT);
  assert.equal(ownDeletion.kind, "allowed-owner");
  assert.equal(recreations, 0, "canalul sters de bot nu se recreeaza");
  assert.equal(published.length, 1);

  await runtime.handleStructureChange(event(), "channelDelete", "chan-strain", SNAPSHOT);
  assert.equal(recreations, 1, "o stergere straina se repara in continuare");
  const ownCreation = await runtime.handleStructureChange(event(), "channelCreate", "chan-bucla-2");
  assert.equal(ownCreation.kind, "allowed-owner");
  assert.equal(cache.has("chan-bucla-2"), true, "canalul recreat de bot nu este sters");
});

test("o stergere esuata nu este tinuta minte ca facuta de bot", async () => {
  const guild = adaptStructureGuardGuild(moduleContext<object>({
    id: "g1",
    members: { me: { id: "bot-1" } },
    channels: { cache: { get: () => ({ delete: async () => { throw new Error("Missing Permissions"); } }) } },
    roles: { everyone: { id: "everyone" }, cache: { get: () => undefined } }
  }), "g1", createOwnStructureChanges(), silentFailures, NOW, async () => undefined);
  await assert.rejects(async () => guild.removeCreatedResource("channelCreate", "chan-esuat", "fara aprobare"), /Missing Permissions/);
  assert.equal(await authorId(guild.findStructureActor("channelDelete", "chan-esuat")), null);
});

test("stergerea resursei refuzate la creare nu o readuce si nu consuma o aprobare", async () => {
  const setup = harness({ live: ["chan-nou"], removeFails: true });
  await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-nou");
  setup.live.delete("chan-nou");

  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelDelete", "chan-nou", SNAPSHOT);

  assert.deepEqual(setup.recreated, []);
  assert.equal(outcome.kind === "signalled" && outcome.rollback, null);
});

test("o resursa creata fara aprobare si stearsa intre timp de altcineva conteaza ca revenita", async () => {
  const setup = harness({ removeFails: true });
  const outcome = await setup.runtime.handleStructureChange(setup.guild, "channelCreate", "chan-nou");
  assert.equal(outcome.kind === "sanctioned" && outcome.rollback.verified, true);
  assert.deepEqual(setup.logs.filter(entry => entry.includes("nu s-a confirmat")), []);
});
