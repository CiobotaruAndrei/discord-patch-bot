import { silentFailures } from "../silentFailures.js";
import { authoredBy } from "./authoredBy.js";
import test from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";

import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import { createProtectedResourceRuntime } from "../../features/protected-resources/protectedResourceRuntime.js";
import { createProtectedResourceRepository } from "../../features/protected-resources/protectedResourceRepository.js";
import { captureSnapshot } from "../../features/resource-state/resourceState.js";
import { protectedResourceLines } from "../../features/protected-resources/commands/protectedResourceMessages.js";
import { renderIncident } from "../../features/protected-resources/protectedResourceSanction.js";
import { planRoleSanction } from "../../features/moderation-guard/elevatedRoleSanction.js";
import { protectedResourceStore } from "./protectedResourceStore.js";
import { adaptProtectedResourceGuild } from "../../app/runtime/protectedResourceGuildAdapter.js";
import { valueAt } from "../recordedValuePath.js";

import type { PermittedChange } from "../../features/anti-raid/permittedChanges.js";
import type { ProtectedResourceGuild } from "../../features/protected-resources/protectedResourceRuntime.js";
import type { ProtectedResourceSnapshot } from "../../features/resource-state/resourceState.js";
import type { SanctionRole } from "../../features/moderation-guard/elevatedRoleSanction.js";
import { itemAt } from "../itemAt.js";

const NOW = Date.parse("2026-08-01T12:00:00.000Z");

function channel(overrides: Record<string, unknown> = {}) {
  return {
    name: "reguli",
    rawPosition: 1,
    parentId: "cat-1",
    type: 0,
    permissionOverwrites: { cache: { values: () => [{ id: "everyone", type: 0, allow: 0n, deny: 1024n }] } },
    ...overrides
  };
}

function channelState(overrides: Record<string, unknown> = {}) {
  return captureSnapshot(channel(overrides));
}

function role(id: string, name: string, position: number, elevated: boolean, managed = false): SanctionRole {
  return { id, name, position, managed, elevated };
}

function harness(options: {
  guardEnabled?: boolean;
  raidConfirmed?: boolean;
  auditActor?: string | null;
  approvedActions?: readonly string[];
  approvalsUnavailable?: boolean;
  actorRoles?: readonly SanctionRole[];
  restoreOk?: boolean;
  recreatedId?: string | null;
  rolePositioned?: boolean;
  ownerId?: string;
  existingChannels?: readonly string[];
  settingsUnavailable?: boolean;
  deletedRoles?: readonly string[];
} = {}) {
  const escalated: string[] = [];
  const logs: string[] = [];
  const published: string[] = [];
  const restored: string[] = [];
  const restoredSnapshots: ProtectedResourceSnapshot[] = [];
  const recreated: string[] = [];
  const removedRoles: string[][] = [];
  const consumeRequests: string[][] = [];
  const signals: Array<string | null> = [];
  const signalledAt: number[] = [];
  const remembered: string[][] = [];
  const permitted: PermittedChange[] = [];
  const model = protectedResourceStore();
  const repository = createProtectedResourceRepository(model);

  const runtime = createProtectedResourceRuntime({
    retrySanctionLater: async () => undefined,
    retryRefillLater: () => undefined,
    ProtectedResourceModel: model,
    guard: {
      readSituation: async () => ({
        guardEnabled: options.guardEnabled ?? true,
        raidConfirmed: options.raidConfirmed ?? false,
        unavailable: options.settingsUnavailable ?? false
      }),
      consumeResourceApproval: async (_guildId, _requesterId, _resourceId, actions) => {
        if (options.approvalsUnavailable) throw new Error("Mongo indisponibil");
        const approved = options.approvedActions;
        if (!approved) return null;
        consumeRequests.push([...actions]);
        if (!actions.every(action => approved.includes(action))) return null;
        return actions.map(action => ({ _id: `req-${action}` }));
      }
    },
    publish: async (_guildId, body) => { published.push(body); return undefined; },
    signalAntiRaid: async (_guildId, _resourceId, change) => { signals.push(change.actorId); signalledAt.push(change.at); },
    reportRaidActor: async (_guildId, actorId) => { escalated.push(actorId); },
    rememberRecreated: async (...entry) => { remembered.push(entry); },
    rememberPermitted: async (_guildId, change) => { permitted.push(change); },
    logger: (_level, _scope, message) => { logs.push(message); },
    now: () => NOW
  });

  const guild: ProtectedResourceGuild = {
    id: "g1",
    ownerId: options.ownerId ?? "owner-1",
    selfBotId: "self-bot",
    eventTime: NOW - 8_000,
    everyoneRoleId: "everyone",
    botHighestRolePosition: 50,
    resolveActor: async actorId => ({
      id: actorId,
      roles: (options.actorRoles ?? []).filter(held => !removedRoles.flat().includes(held.id)),
      removeRoles: async ids => { removedRoles.push([...ids]); return undefined; }
    }),
    findAuditActor: async () => authoredBy(options.auditActor === undefined ? "mod-1" : options.auditActor),
    hasChannel: id => (options.existingChannels ?? ["cat-1"]).includes(id),
    hasRole: id => !(options.deletedRoles ?? []).includes(id),
    restoreChannel: async (id, snapshot) => { restored.push(id); restoredSnapshots.push(snapshot); return options.restoreOk ?? true; },
    restoreRole: async (id, snapshot) => { restored.push(id); restoredSnapshots.push(snapshot); return options.restoreOk ?? true; },
    recreateChannel: async () => { recreated.push("channel"); return options.recreatedId === undefined ? "canal-nou" : options.recreatedId; },
    recreateRole: async () => { recreated.push("role"); return { roleId: options.recreatedId === undefined ? "rol-nou" : options.recreatedId, positioned: options.rolePositioned ?? true }; }
  };

  return { runtime, guild, repository, model, published, restored, restoredSnapshots, recreated, removedRoles, consumeRequests, signals, remembered, permitted, logs, escalated, signalledAt };
}

async function protect(harnessed: ReturnType<typeof harness>, type: "channel" | "role" = "channel") {
  await harnessed.repository.add({
    guildId: "g1", resourceId: "c1", type, addedBy: "owner-1",
    snapshot: captureSnapshot(channel()), degraded: false, degradedReasons: [], preventionApplied: true
  });
}

test("o resursa neprotejata nu declanseaza nimic", async () => {
  const setup = harness();
  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "necunoscut", channelState({ name: "altceva" }));

  assert.deepEqual(outcome, { kind: "not-protected" });
  assert.equal(setup.published.length, 0);
});

test("cu moderation-guard oprit nu se sanctioneaza, dar snapshot-ul urmareste realitatea", async () => {
  const setup = harness({ guardEnabled: false });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "redenumit" }));

  assert.deepEqual(outcome, { kind: "guard-off" });
  assert.equal(setup.published.length, 0);
  assert.equal(setup.restored.length, 0);
  const stored = await setup.repository.read("g1", "c1");
  assert.equal(stored?.snapshot.name, "redenumit", "fara poarta activa, snapshot-ul nu are voie sa ramana in urma");
});

test("in raid, o resursa protejata modificata e corectata imediat, nu lasata pe seama recovery (F-30)", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "redenumit" }));

  assert.equal(outcome.kind, "raid-active");
  assert.equal(outcome.kind === "raid-active" && outcome.corrected, true);
  assert.deepEqual(setup.restored, ["c1"], "corectia se aplica inaintea escaladarii, nu dupa incheierea raidului");
});

test("in raid, cine modifica fara aprobare o resursa protejata intra in incident", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "redenumit" }), channelState());
  assert.deepEqual([setup.restored, setup.escalated], [["c1"], ["mod-1"]]);
});

test("in raid, o resursa protejata modificata de cineva necunoscut este corectata fara sa acuze pe nimeni", async () => {
  const setup = harness({ raidConfirmed: true, auditActor: null });
  await protect(setup);
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "redenumit" }), channelState());
  assert.deepEqual([setup.restored, setup.escalated], [["c1"], []]);
});

for (const [who, options] of [["ownerul", { auditActor: "owner-1" }], ["cineva cu aprobare", { approvedActions: ["rename"] }]] as const) {
  test(`in raid, redenumirea facuta de ${who} pe o resursa protejata ramane`, async () => {
    const setup = harness({ raidConfirmed: true, ...options });
    await protect(setup);
    await setup.runtime.handleResourceUpdate(setup.guild, "c1", lockedChannelState({ name: "redenumit" }), lockedChannelState());
    assert.deepEqual([setup.restored, setup.escalated], [[], []]);
    const stored = (await setup.repository.read("g1", "c1"))?.snapshot;
    assert.equal(stored?.name, "redenumit");
    assert.deepEqual(stored?.overwrites, channelState().overwrites, "blocarea pusa de anti-raid nu devine starea de referinta");
  });
}

test("in raid, permisiunile schimbate de owner raman si dupa ce un atacator modifica acelasi rol", async () => {
  const roleState = (name: string, permissions: bigint) => captureSnapshot({ name, rawPosition: 1, permissions });
  const actors = ["owner-1", "atacator"];
  const setup = harness({ raidConfirmed: true });
  setup.guild.findAuditActor = async () => authoredBy(actors.shift() ?? null);
  await setup.repository.add({
    guildId: "g1", resourceId: "c1", type: "role", addedBy: "owner-1",
    snapshot: roleState("moderatori", 1n), degraded: false, degradedReasons: [], preventionApplied: true
  });
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", roleState("moderatori", 3n), roleState("moderatori", 1n));
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", roleState("spart", 3n), roleState("moderatori", 3n));
  assert.deepEqual(setup.restoredSnapshots.map(({ name, permissions }) => [name, permissions]), [["moderatori", "3"]]);
  assert.deepEqual(setup.escalated, ["atacator"]);
});

test("in raid, accesul schimbat de owner pe un canal blocat se pastreaza fara blocarea anti-raid", async () => {
  const withRole = (state: ProtectedResourceSnapshot) => ({ ...state, overwrites: [...state.overwrites, { id: "rol-nou", type: 0, allow: "1024", deny: "0" }] });
  const setup = harness({ raidConfirmed: true, auditActor: "owner-1" });
  await protect(setup);
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", withRole(lockedChannelState()), lockedChannelState());
  assert.deepEqual((await setup.repository.read("g1", "c1"))?.snapshot.overwrites, withRole(channelState()).overwrites);
});

test("in raid, permisiunile puse chiar de bot nu devin starea de referinta", async () => {
  const setup = harness({ raidConfirmed: true, auditActor: "self-bot" });
  await protect(setup);
  const opened = { ...channelState(), overwrites: [{ id: "rol-nou", type: 0, allow: "1024", deny: "0" }] };
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", opened, channelState());
  assert.deepEqual((await setup.repository.read("g1", "c1"))?.snapshot, channelState());
});

test("in raid, corectia unei resurse protejate nu ii schimba locul in lista", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "spart", rawPosition: 4 }));
  assert.deepEqual(setup.restoredSnapshots.map(({ name, position }) => [name, position]), [["reguli", 4]]);
});

test("permisiunea unui rol sters nu este pusa inapoi pe resursa protejata", async () => {
  for (const raidConfirmed of [true, false]) {
    const setup = harness({ raidConfirmed, deletedRoles: ["everyone"] });
    await protect(setup);
    const live = channelState({ permissionOverwrites: { cache: { values: () => [] } } });
    await setup.runtime.handleResourceUpdate(setup.guild, "c1", live, live);
    assert.deepEqual(setup.restored, []);
  }
});

test("in raid, snapshotul NU avanseaza din starea neautorizata (F-30)", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);

  await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "redenumit-de-atacator" }));
  const record = await setup.repository.read("g1", "c1");

  assert.equal(record?.snapshot.name, "reguli",
    "daca baseline-ul preia numele atacatorului, recovery nu mai are ce restaura");
});

test("in raid, o modificare identica cu snapshotul nu declanseaza corectie (F-30)", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({}));

  assert.equal(outcome.kind === "raid-active" && outcome.corrected, false);
  assert.deepEqual(setup.restored, []);
});

test("o modificare identica cu snapshot-ul nu e tratata ca incident", async () => {
  const setup = harness();
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState());

  assert.deepEqual(outcome, { kind: "no-change" });
  assert.equal(setup.restored.length, 0);
});

test("ownerul modifica direct, iar snapshot-ul se actualizeaza la noua stare", async () => {
  const setup = harness({ auditActor: "owner-1" });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "owner-a-schimbat" }));

  assert.deepEqual(outcome, { kind: "allowed-owner" });
  assert.equal(setup.restored.length, 0);
  assert.equal(setup.published.length, 0);
  assert.equal((await setup.repository.read("g1", "c1"))?.snapshot.name, "owner-a-schimbat");
});

test("o aprobare exacta lasa modificarea sa treaca si muta snapshot-ul", async () => {
  const setup = harness({ approvedActions: ["move"] });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ parentId: "cat-2" }));

  assert.deepEqual(outcome, { kind: "allowed-approval", requestId: "req-move" });
  assert.equal(setup.restored.length, 0);
  assert.equal((await setup.repository.read("g1", "c1"))?.snapshot.parentId, "cat-2");
});

test("autorul neconfirmat prin Audit Log NU produce sanctiune si nu restaureaza orbeste, dar alerteaza ownerul (F-22)", async () => {
  const setup = harness({ auditActor: null });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "cine-a-facut" }));

  assert.equal(outcome.kind, "actor-unknown");
  assert.equal(setup.removedRoles.length, 0, "specificatia interzice sanctionarea unei persoane alese la intamplare");
  assert.equal(setup.restored.length, 0, "fara autor confirmat nu se restaureaza orbeste");
  assert.equal(setup.published.length, 1, "tacerea ascundea incidentul: ownerul trebuie sa afle ca resursa a fost modificata");
  assert.match(itemAt(setup.published, 0), /autorul nu a putut fi confirmat/i);
  const record = await setup.repository.read("g1", "c1");
  assert.equal(record?.snapshot.name, "reguli", "snapshot-ul ramane referinta buna cat timp incidentul nu e atribuit");
  assert.ok(record?.ownerInterventionAt, "incidentul e marcat ca owner-intervention-required");
});

test("o modificare neautorizata e restaurata, autorul isi pierde rolurile si incidentul e publicat", async () => {
  const setup = harness({
    actorRoles: [role("r-mod", "Moderator", 10, true), role("r-membru", "Membru", 2, false)]
  });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "furat" }));

  assert.deepEqual(outcome, { kind: "corrected", actions: ["rename"], restored: true, recreatedId: null });
  assert.deepEqual(setup.restored, ["c1"]);
  assert.deepEqual(setup.removedRoles, [["r-mod"]], "se elimina doar rolurile cu permisiuni ridicate");
  assert.match(itemAt(setup.published, 0), /<@mod-1>/);
  assert.match(itemAt(setup.published, 0), /Moderator/);
  assert.match(itemAt(setup.published, 0), /redenumire/);
});

test("un canal protejat sters este recreat din snapshot, cu ID nou legat de cel vechi", async () => {
  const setup = harness({ actorRoles: [role("r-mod", "Moderator", 10, true)] });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceDelete(setup.guild, "c1");

  assert.deepEqual(outcome, { kind: "corrected", actions: ["delete"], restored: true, recreatedId: "canal-nou" });
  assert.equal(await setup.repository.read("g1", "c1"), null);
  const rebound = await setup.repository.read("g1", "canal-nou");
  assert.equal(rebound?.recreatedFromId, "c1");
  assert.equal(rebound?.snapshot.name, "reguli", "snapshot-ul trece la resursa recreata");
  assert.match(itemAt(setup.published, 0), /nu pot fi recuperate/);
});

test("un rol sau o categorie cu ID nou nu face ca urmatoarea modificare aprobata sa para neautorizata", async () => {
  const setup = harness({ approvedActions: ["rename"] });
  const overwrites = (id: string) => ({ cache: new Map([[id, { id, type: 0, allow: 0n, deny: 16n }]]) });
  await setup.repository.add({
    guildId: "g1", resourceId: "c1", type: "channel", addedBy: "owner-1",
    snapshot: captureSnapshot(channel({ parentId: "cat-veche", permissionOverwrites: overwrites("rol-vechi") })),
    degraded: false, degradedReasons: [], preventionApplied: true, preventionTargets: [{ id: "rol-vechi", previous: "allow" }]
  });

  await setup.repository.replaceReferences("g1", "cat-veche", "cat-noua");
  await setup.repository.replaceReferences("g1", "rol-vechi", "rol-nou");
  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "aprobat", parentId: "cat-noua", permissionOverwrites: overwrites("rol-nou") }));

  assert.deepEqual(outcome, { kind: "allowed-approval", requestId: "req-rename" });
  assert.equal((await setup.repository.read("g1", "c1"))?.preventionTargets?.[0]?.id, "rol-nou", "la remove se restaureaza accesul rolului existent");
});

test("dupa recreare, interventia ceruta ownerului ramane pe resursa noua", async () => {
  const setup = harness({ actorRoles: [role("r-sus", "Sef", 60, true)] });
  await protect(setup);

  await setup.runtime.handleResourceDelete(setup.guild, "c1");

  assert.ok((await setup.repository.read("g1", "canal-nou"))?.ownerInterventionAt);
});

test("daca ID-ul nou nu poate fi salvat, ownerul afla ca resursa recreata nu mai este protejata", async () => {
  const setup = harness({ actorRoles: [role("r-mod", "Moderator", 10, true)] });
  await protect(setup);
  setup.model.updateOne = async () => { throw new Error("mongo cazut"); };

  await setup.runtime.handleResourceDelete(setup.guild, "c1");

  assert.match(setup.published.at(-1) ?? "", /canal-nou.*NU mai este protejata/);
});

test("cand recrearea esueaza, incidentul o spune in loc sa pretinda ca s-a restaurat", async () => {
  const setup = harness({ recreatedId: null, actorRoles: [] });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceDelete(setup.guild, "c1");

  assert.equal(outcome.kind, "corrected");
  assert.equal(outcome.kind === "corrected" && outcome.restored, false);
  assert.match(itemAt(setup.published, 0), /NU a putut fi restaurata/);
});

test("stergerea de catre owner scoate resursa din protectie fara sa o recreeze", async () => {
  const setup = harness({ auditActor: "owner-1" });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceDelete(setup.guild, "c1");

  assert.deepEqual(outcome, { kind: "allowed-owner" });
  assert.equal(setup.recreated.length, 0, "ownerul care sterge intentionat nu primeste canalul inapoi");
  assert.equal(await setup.repository.read("g1", "c1"), null);
});

test("rolurile gestionate de integrare si cele peste rolul botului sunt raportate ca neeliminabile", () => {
  const plan = planRoleSanction({
    actorRoles: [
      role("r1", "Moderator", 10, true),
      role("r2", "Bot Premium", 20, true, true),
      role("r3", "Head Admin", 80, true),
      role("everyone", "@everyone", 0, true)
    ],
    botHighestRolePosition: 50,
    everyoneRoleId: "everyone"
  });

  assert.deepEqual(plan.removable.map(entry => entry.id), ["r1"]);
  assert.deepEqual(plan.blocked.map(entry => entry.id), ["r2", "r3"]);
  assert.match(renderIncident({
    actorId: "u1", resourceLabel: "channel `c1`", actions: ["permissions"],
    restored: true, recreatedId: null,
    outcome: { actorKnown: true, attempted: true, removed: plan.removable, blocked: plan.blocked, failed: [], verified: true, ownerInterventionRequired: true }
  }), /NU au putut fi eliminate/);
});

test("un autor fara roluri cu permisiuni ridicate primeste un raport onest, nu unul gol", () => {
  const plan = planRoleSanction({
    actorRoles: [role("r1", "Membru", 1, false)],
    botHighestRolePosition: 50,
    everyoneRoleId: "everyone"
  });

  assert.deepEqual(plan.removable, []);
  assert.deepEqual(plan.blocked, []);
  assert.match(renderIncident({
    actorId: "u1", resourceLabel: "role `r9`", actions: ["delete"],
    restored: false, recreatedId: null,
    outcome: { actorKnown: true, attempted: true, removed: [], blocked: [], failed: [], verified: true, ownerInterventionRequired: false }
  }), /nu avea roluri cu permisiuni ridicate/);
});

test("in raid, stergerea unei resurse protejate PASTREAZA inregistrarea si o marcheaza (F-21)", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceDelete(setup.guild, "c1");

  assert.equal(outcome.kind, "raid-active");
  assert.equal(outcome.kind === "raid-active" && outcome.corrected, false,
    "recrearea in timpul raidului ar intra in conflict cu planul de recovery");
  const record = await setup.repository.read("g1", "c1");
  assert.ok(record, "snapshotul necesar restaurarii nu poate fi sters de atacator");
  assert.ok(record?.deletedDuringRaidAt instanceof Date, "resursa e marcata ca stearsa in raid, ca anti-raid sa o poata recrea");
});

test("in afara raidului, o stergere aprobata elimina inregistrarea ca inainte", async () => {
  const setup = harness({ guardEnabled: false });
  await protect(setup);

  await setup.runtime.handleResourceDelete(setup.guild, "c1");

  assert.equal(await setup.repository.read("g1", "c1"), null, "cu poarta oprita comportamentul de dinainte ramane");
});

test("rebindarea dupa recreare confirmata curata marcajul de stergere in raid (F-21)", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);
  await setup.runtime.handleResourceDelete(setup.guild, "c1");

  const rebound = await setup.repository.rebind("g1", "c1", "c1-nou");

  assert.equal(rebound?.resourceId, "c1-nou");
  assert.equal(rebound?.deletedDuringRaidAt, null, "dupa recreare confirmata resursa nu mai e in asteptare");
});

test("o aprobare pentru o singura actiune NU lasa sa treaca celelalte modificari din acelasi eveniment (F-20)", async () => {
  const setup = harness({ approvedActions: ["rename"] });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(
    setup.guild,
    "c1",
    channelState({ name: "furat", rawPosition: 9 })
  );

  assert.equal(outcome.kind, "corrected", "redenumirea era aprobata, mutarea de pozitie nu; setul efectiv difera de cel aprobat");
  assert.deepEqual(setup.consumeRequests.at(-1), ["rename", "reposition"], "aprobarea se cere pentru toate modificarile detectate");
  assert.deepEqual(setup.restored, ["c1"]);
});

test("cand toate modificarile din eveniment sunt aprobate, schimbarea trece si snapshotul avanseaza (F-20)", async () => {
  const setup = harness({ approvedActions: ["rename", "reposition"] });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(
    setup.guild,
    "c1",
    channelState({ name: "redenumit", rawPosition: 9 })
  );

  assert.equal(outcome.kind, "allowed-approval");
  assert.equal(setup.restored.length, 0);
  assert.equal((await setup.repository.read("g1", "c1"))?.snapshot.name, "redenumit");
});

test("un canal decalat de altul creat langa el nu produce incident, iar redenumirea aprobata de dupa trece", async () => {
  const setup = harness({ auditActor: null, approvedActions: ["rename"] });
  await protect(setup);

  const shifted = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ rawPosition: 2 }), channelState());
  setup.guild.findAuditActor = async () => authoredBy("mod-1");
  const renamed = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "nou", rawPosition: 2 }), channelState({ rawPosition: 2 }));

  assert.deepEqual(shifted, { kind: "position-shifted" });
  assert.deepEqual(renamed, { kind: "allowed-approval", requestId: "req-rename" });
  assert.deepEqual([setup.published, setup.restored], [[], []]);
  assert.equal((await setup.repository.read("g1", "c1"))?.ownerInterventionAt ?? null, null);
});

test("o pozitie decalata cat botul era oprit nu este pusa pe seama celui care modifica resursa", async () => {
  const setup = harness({ approvedActions: ["rename"] });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "nou", rawPosition: 7 }), channelState({ rawPosition: 7 }));

  assert.deepEqual(outcome, { kind: "allowed-approval", requestId: "req-rename" });
  assert.equal((await setup.repository.read("g1", "c1"))?.snapshot.position, 7);
});

test("aprobarea mutarii in alta categorie acopera si pozitia noua, dar nu si redenumirea", async () => {
  const setup = harness({ approvedActions: ["move"] });
  await protect(setup);

  const moved = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ parentId: "cat-2", rawPosition: 9 }), channelState());
  const renamed = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ parentId: "cat-3", rawPosition: 3, name: "furat" }), channelState({ parentId: "cat-2", rawPosition: 9 }));

  assert.deepEqual(moved, { kind: "allowed-approval", requestId: "req-move" });
  assert.equal(renamed.kind, "corrected");
});

test("un canal scos din categorie fiindca aceasta a fost stearsa nu produce incident", async () => {
  for (const deletedMeanwhile of [false, true]) {
    const existing = deletedMeanwhile ? ["cat-1"] : [];
    const setup = harness({ auditActor: null, existingChannels: existing });
    await protect(setup);
    const guild = { ...setup.guild, findAuditActor: async () => { existing.length = 0; return null; } };

    const outcome = await setup.runtime.handleResourceUpdate(guild, "c1", channelState({ parentId: null, rawPosition: 4 }), channelState());

    assert.equal(outcome.kind, deletedMeanwhile ? "category-deleted" : "position-shifted");
    assert.deepEqual(setup.published, []);
    assert.equal((await setup.repository.read("g1", "c1"))?.snapshot.parentId, "cat-1", "legatura ramane, ca sa treaca pe categoria recreata");
  }
});

test("un canal scos dintr-o categorie care inca exista ramane incident fara autor confirmat", async () => {
  const setup = harness({ auditActor: null });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ parentId: null }), channelState());

  assert.equal(outcome.kind, "actor-unknown");
  assert.equal(setup.published.length, 1);
});

test("in raid, un canal protejat doar decalat de canalele create nu este mutat inapoi", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ rawPosition: 12 }), channelState());

  assert.deepEqual(outcome, { kind: "raid-active", corrected: false, restored: false });
  assert.deepEqual([setup.published, setup.restored], [[], []]);
});

test("cand aprobarea nu poate fi citita, resursa este restaurata fara sanctiune", async () => {
  const setup = harness({ approvalsUnavailable: true, actorRoles: [role("r-mod", "Moderator", 5, true)] });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "redenumit" }));

  assert.equal(outcome.kind, "corrected");
  assert.deepEqual(setup.restored, ["c1"]);
  assert.deepEqual(setup.removedRoles, []);
  assert.match(setup.published[0] ?? "", /Aprobarea autorului nu a putut fi citita/);
});

const SEND = PermissionFlagsBits.SendMessages;
const VIEW = PermissionFlagsBits.ViewChannel;

function lockedChannelState(overrides: Record<string, unknown> = {}) {
  return captureSnapshot(lockedChannel(overrides));
}

function lockedChannel(overrides: Record<string, unknown> = {}) {
  return channel({
    permissionOverwrites: { cache: { values: () => [
      { id: "everyone", type: 0, allow: 0n, deny: 1024n | SEND },
      { id: "self-bot", type: 1, allow: VIEW | SEND, deny: 0n }
    ] } },
    ...overrides
  });
}

test("in raid, lockdown-ul pus de anti-raid pe un canal protejat nu este anulat", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", lockedChannelState());

  assert.deepEqual(outcome, { kind: "raid-active", corrected: false, restored: false });
  assert.deepEqual(setup.restored, []);
  assert.deepEqual(setup.published, []);
});

test("in raid, corectarea unui canal protejat pastreaza lockdown-ul si anuleaza restul", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", lockedChannelState({ name: "redenumit" }));

  assert.equal(outcome.kind === "raid-active" && outcome.corrected, true);
  assert.equal(setup.restoredSnapshots[0]?.name, "reguli");
  assert.deepEqual(setup.restoredSnapshots[0]?.overwrites, [
    { id: "everyone", type: 0, allow: "0", deny: String(1024n | SEND) },
    { id: "self-bot", type: 1, allow: String(VIEW | SEND), deny: "0" }
  ]);
});

test("in raid, un acces nou dat altcuiva pe canalul protejat este in continuare anulat", async () => {
  const setup = harness({ raidConfirmed: true });
  await protect(setup);

  await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({
    permissionOverwrites: { cache: { values: () => [
      { id: "everyone", type: 0, allow: 0n, deny: 1024n | SEND },
      { id: "atacator", type: 1, allow: SEND, deny: 0n }
    ] } }
  }));

  assert.deepEqual(setup.restoredSnapshots[0]?.overwrites.map(entry => entry.id), ["everyone"]);
});

test("o modificare aprobata care produce doua evenimente nu ajunge anulata de al doilea", async () => {
  const approvedActions = ["rename"];
  const setup = harness({ approvedActions });
  await protect(setup);
  const changed = channelState({ name: "redenumit" });
  setup.guild.findAuditActor = async () => {
    await new Promise(resolve => setImmediate(resolve));
    if (setup.consumeRequests.length > 0) approvedActions.length = 0;
    return authoredBy("mod-1");
  };

  const outcomes = await Promise.all([
    setup.runtime.handleResourceUpdate(setup.guild, "c1", changed),
    setup.runtime.handleResourceUpdate(setup.guild, "c1", changed)
  ]);

  assert.deepEqual(outcomes.map(outcome => outcome.kind), ["allowed-approval", "no-change"]);
  assert.deepEqual(setup.restored, []);
  assert.deepEqual(setup.removedRoles, []);
});

test("o resursa a carei protectie nu poate fi citita nu este raportata ca neprotejata", async () => {
  const setup = harness();
  await protect(setup);
  setup.model.findOne = () => { throw new Error("Mongo indisponibil"); };

  assert.deepEqual(await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "altul" })), { kind: "guard-unavailable" });
  assert.deepEqual(await setup.runtime.handleResourceDelete(setup.guild, "c1"), { kind: "guard-unavailable" });
});

test("o modificare neverificata fiindca setarile nu pot fi citite ramane in log", async () => {
  const setup = harness({ settingsUnavailable: true });
  await protect(setup);
  assert.deepEqual(await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "altul" })), { kind: "guard-unavailable" });
  assert.deepEqual(await setup.runtime.handleResourceDelete(setup.guild, "c1"), { kind: "guard-unavailable" });
  assert.equal(setup.logs.length, 2);
  assert.match(itemAt(setup.logs, 0), /nu a fost verificata/);
});

test("numai stergerea neaprobata a unei resurse protejate ajunge semnal anti-raid", async () => {
  const refused = harness();
  await protect(refused);
  await refused.runtime.handleResourceDelete(refused.guild, "c1");
  assert.deepEqual([refused.signals, refused.signalledAt], [["mod-1"], [NOW - 8_000]]);
  assert.deepEqual(refused.remembered, [["g1", "c1", "canal-nou"]]);

  const approved = harness({ approvedActions: ["delete"] });
  await protect(approved);
  await approved.runtime.handleResourceDelete(approved.guild, "c1");
  assert.deepEqual([approved.signals, approved.recreated], [[], []]);
});

test("cererea de interventie a ownerului apare in lista si dispare dupa o sanctiune reusita", async () => {
  const actorRoles = [role("r-mod", "Moderator", 90, true)];
  const setup = harness({ actorRoles });
  await protect(setup);

  await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "furat" }));
  const blocked = await setup.repository.list("g1");
  assert.match(protectedResourceLines(blocked).join("\n"), /Interventia ownerului ceruta/);

  actorRoles[0] = role("r-mod", "Moderator", 10, true);
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "furat iar" }));
  const solved = await setup.repository.list("g1");
  assert.equal(solved[0]?.ownerInterventionAt ?? null, null);
  assert.doesNotMatch(protectedResourceLines(solved).join("\n"), /Interventia ownerului ceruta/);
});

test("un canal fara categorie si fara subiect este scos din categoria in care a fost mutat", async () => {
  const edits: unknown[] = [];
  const target = { edit: async (payload: unknown) => { edits.push(payload); } };
  const guild = adaptProtectedResourceGuild({ channels: { cache: new Map([["c1", target], ["cat", target]]) } }, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { tracker: { found: () => undefined, settle: async () => undefined } });

  await guild.restoreChannel("c1", captureSnapshot(channel({ type: 0, parentId: null, topic: null })));
  await guild.restoreChannel("cat", captureSnapshot(channel({ type: 4, parentId: null, topic: null })));

  assert.equal(valueAt(edits[0], "parent"), null, "fara null explicit, Discord pastreaza categoria pusa de autor");
  assert.equal(valueAt(edits[0], "topic"), null);
  assert.equal(valueAt(edits[1], "parent"), undefined, "o categorie nu are parinte");
});

test("cine schimba doar descrierea nu raspunde pentru o schimbare mai veche fara autor", async () => {
  const setup = harness({ auditActor: null });
  await protect(setup);
  const renamed = channelState({ name: "redenumit-de-necunoscut" });
  assert.equal((await setup.runtime.handleResourceUpdate(setup.guild, "c1", renamed, channelState())).kind, "actor-unknown");

  const bystander = { ...setup.guild, findAuditActor: async () => authoredBy("mod-nevinovat") };
  const outcome = await setup.runtime.handleResourceUpdate(bystander, "c1", channelState({ name: "redenumit-de-necunoscut", topic: "nou" }), renamed);

  assert.deepEqual(outcome, { kind: "no-change" });
  assert.deepEqual(setup.removedRoles, []);
  assert.equal((await setup.repository.read("g1", "c1"))?.snapshot.name, "reguli", "schimbarea nerezolvata nu devine starea protejata");
});

test("o aprobare muta in snapshot numai ce acopera, nu si o schimbare mai veche fara autor", async () => {
  const setup = harness({ approvedActions: ["rename"] });
  await protect(setup);
  const opened = { permissionOverwrites: { cache: { values: () => [] } } };

  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ ...opened, name: "aprobat" }), channelState(opened));

  assert.deepEqual(outcome, { kind: "allowed-approval", requestId: "req-rename" });
  const stored = await setup.repository.read("g1", "c1");
  assert.equal(stored?.snapshot.name, "aprobat");
  assert.equal(stored?.snapshot.overwrites.length, 1);
});

test("un rol protejat recreat, dar nemutat la locul lui, ramane protejat, iar ownerul afla", async () => {
  const setup = harness({ rolePositioned: false });
  await setup.repository.add({
    guildId: "g1", resourceId: "r1", type: "role", addedBy: "owner-1",
    snapshot: captureSnapshot({ name: "Staff", rawPosition: 60 }), degraded: false, degradedReasons: [], preventionApplied: true
  });

  const outcome = await setup.runtime.handleResourceDelete(setup.guild, "r1");

  assert.equal(outcome.kind === "corrected" && outcome.recreatedId, "rol-nou");
  assert.ok(await setup.repository.read("g1", "rol-nou"));
  assert.match(setup.published.join("\n"), /nu a putut fi mutat la locul lui/);
});

test("in raid, stergerea facuta de owner sau cu aprobare scoate resursa din protectie, a atacatorului nu", async () => {
  const outcomes = [];
  for (const options of [{ auditActor: "owner-1" }, { approvedActions: ["delete"] }, {}]) {
    const setup = harness({ raidConfirmed: true, ...options });
    await protect(setup);
    const { kind } = await setup.runtime.handleResourceDelete(setup.guild, "c1");
    outcomes.push([kind, await setup.repository.read("g1", "c1") !== null, setup.signals.length, setup.escalated.length, setup.permitted.length]);
  }
  assert.deepEqual(outcomes, [["allowed-owner", false, 0, 0, 0], ["allowed-approval", false, 0, 0, 1], ["raid-active", true, 1, 1, 0]]);
});

test("o redenumire aprobata este retinuta pentru refacerea de dupa raid, doar cu partea aprobata", async () => {
  const setup = harness({ approvedActions: ["rename"] });
  await protect(setup);
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ name: "redenumit", topic: "altul" }), channelState());
  assert.deepEqual(setup.permitted.map(entry => [entry.kind, entry.resourceId, entry.after?.name, entry.after?.topic]), [["channel", "c1", "redenumit", null]]);
});

test("in raid, botul nu isi corecteaza propriile modificari, nici cand canalul a revenit intre timp", async () => {
  const altered = channelState({ name: "redenumit" });
  const own = harness({ raidConfirmed: true, auditActor: null });
  await protect(own);
  await own.runtime.handleResourceUpdate({ ...own.guild, restoredState: () => altered }, "c1", altered, channelState());
  assert.deepEqual(own.restored, []);
  await own.runtime.handleResourceUpdate({ ...own.guild, restoredState: () => altered }, "c1", channelState({ name: "furat" }), altered);
  assert.deepEqual(own.restored, ["c1"], "o schimbare fara autor, facuta dupa cea a botului, se corecteaza");

  const settled = harness({ raidConfirmed: true });
  await protect(settled);
  await settled.runtime.handleResourceUpdate({ ...settled.guild, liveState: () => channelState() }, "c1", altered, channelState());
  assert.deepEqual([settled.restored, settled.escalated], [[], ["mod-1"]], "autorul raspunde si cand canalul este deja la loc");
});

test("subiectul si celelalte campuri nepazite sunt urmarite, ca o refacere sa nu aduca valori vechi", async () => {
  const setup = harness();
  await protect(setup);
  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ topic: "subiect nou" }), channelState());
  assert.equal(outcome.kind, "no-change");
  assert.equal((await setup.repository.read("g1", "c1"))?.snapshot.topic, "subiect nou");
});

test("legatura cu o categorie recreata nu se pierde cand canalul se schimba in acelasi timp", async () => {
  const setup = harness();
  await protect(setup);
  const stale = (await setup.repository.read("g1", "c1"))?.snapshot;
  assert.ok(stale);
  await setup.repository.replaceReferences("g1", "cat-1", "cat-nou");
  await setup.repository.changeSnapshot("g1", "c1", stale, { ...stale, name: "redenumit" });
  const kept = (await setup.repository.read("g1", "c1"))?.snapshot;
  assert.deepEqual([kept?.name, kept?.parentId], ["redenumit", "cat-nou"]);
});

test("canalul revine si ramane in categoria recreata, chiar daca protectia l-a vazut intre timp fara categorie", async () => {
  const existing = ["cat-1"];
  const setup = harness({ auditActor: null, existingChannels: existing });
  await protect(setup);
  await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ parentId: null }), channelState());
  existing[0] = "cat-nou";
  await setup.repository.replaceReferences("g1", "cat-1", "cat-nou");
  assert.equal((await setup.repository.read("g1", "c1"))?.snapshot.parentId, "cat-nou");
});

test("un canal a carui categorie salvata nu mai exista este tinut in cea de dinaintea schimbarii", async () => {
  const setup = harness({ existingChannels: ["cat-2", "cat-3"] });
  await protect(setup);
  const outcome = await setup.runtime.handleResourceUpdate(setup.guild, "c1", channelState({ parentId: "cat-3" }), channelState({ parentId: "cat-2" }));
  assert.deepEqual([outcome.kind, setup.restoredSnapshots.map(entry => entry.parentId)], ["corrected", ["cat-2"]]);
});

const HOUR_AGO = NOW - 60 * 60_000;

function reviewedLater(setup: ReturnType<typeof harness>, settled = false): ProtectedResourceGuild {
  return { ...setup.guild, reviewsMissedChange: true, findAuditActor: async () => ({ executorId: "mod-1", entryId: "e1", madeAt: HOUR_AGO, settled }) };
}

async function reviewLater(setup: ReturnType<typeof harness>, guild: ProtectedResourceGuild) {
  const record = await setup.repository.read("g1", "c1");
  assert.ok(record);
  return setup.runtime.reviewMissedChanges(guild, record);
}

test("o schimbare facuta cat botul era oprit este corectata si sanctionata dupa pornire", async () => {
  const setup = harness({ actorRoles: [role("r1", "Admin", 3, true)] });
  await protect(setup);
  const guild = { ...reviewedLater(setup), liveState: () => channelState({ name: "redenumit" }) };

  assert.equal((await reviewLater(setup, guild)).kind, "corrected");
  assert.deepEqual(setup.restoredSnapshots.map(({ name }) => name), ["reguli"]);
  assert.deepEqual(setup.removedRoles, [["r1"]]);
  assert.match(setup.published.join(), new RegExp(`<t:${HOUR_AGO / 1000}:R>`));
});

test("o schimbare deja tratata este doar pusa la loc, fara a doua alerta", async () => {
  const setup = harness({ actorRoles: [role("r1", "Admin", 3, true)] });
  await protect(setup);
  await reviewLater(setup, { ...reviewedLater(setup, true), liveState: () => channelState({ name: "redenumit" }) });
  assert.deepEqual([setup.restored, setup.removedRoles, setup.published], [["c1"], [], []]);
});

test("din doua schimbari ratate ramane doar cea aprobata", async () => {
  const setup = harness({ approvedActions: ["rename"] });
  await protect(setup);
  await reviewLater(setup, { ...reviewedLater(setup), liveState: () => channelState({ name: "redenumit", parentId: "cat-2" }) });
  assert.deepEqual(setup.restoredSnapshots.map(({ name, parentId }) => [name, parentId]), [["redenumit", "cat-1"]]);
  assert.equal((await setup.repository.read("g1", "c1"))?.snapshot.name, "redenumit");
});

test("o resursa recreata chiar inainte de oprirea botului nu este recreata a doua oara", async () => {
  const setup = harness();
  await protect(setup);
  const outcome = await reviewLater(setup, { ...reviewedLater(setup), liveState: () => null, recreatedBefore: async () => ["canal-recreat"] });
  assert.equal(outcome.kind === "corrected" && outcome.recreatedId, "canal-recreat");
  assert.deepEqual([setup.recreated, setup.restored], [[], ["canal-recreat"]]);
  assert.equal((await setup.repository.read("g1", "canal-recreat"))?.recreatedFromId, "c1");
  assert.equal(await setup.repository.read("g1", "c1"), null);
});

test("aprobarile necitite amana verificarea tarzie, nu refuza schimbarea", async () => {
  const setup = harness({ approvalsUnavailable: true });
  await protect(setup);
  await assert.rejects(reviewLater(setup, { ...reviewedLater(setup), liveState: () => channelState({ name: "redenumit" }) }));
  assert.deepEqual([setup.restored, setup.published], [[], []]);
});
