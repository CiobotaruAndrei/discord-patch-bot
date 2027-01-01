import { silentFailures } from "../silentFailures.js";
import test from "node:test";
import { listOf } from "../../shared/unknownValues.js";
import assert from "node:assert/strict";
import { recordOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";

import { createMassModerationRuntime } from "../../features/mass-moderation/massModerationRuntime.js";
import { breachesThreshold, distinctTargets, eventsAround } from "../../features/mass-moderation/massModerationTypes.js";
import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import { permissionRequestStore } from "./permissionRequestStore.js";
import { approvalSlices } from "../../features/mass-moderation/massModerationTypes.js";
import { attributeReason, attributedModerator } from "../../features/moderation/moderationAttribution.js";
import { moduleContext } from "../moduleContextStub.js";
import type { MassModerationDeps, MassModerationGuild } from "../../features/mass-moderation/massModerationRuntime.js";
import type { MassModerationEvent } from "../../features/mass-moderation/massModerationTypes.js";
import type { MassModerationModelLike } from "../../features/mass-moderation/massModerationRepository.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

const NOW = Date.parse("2026-08-02T12:00:00.000Z");

function windowModel(): MassModerationModelLike & { docs: Map<string, Record<string, unknown>> } {
  const docs = new Map<string, Record<string, unknown>>();
  return {
    docs,
    findOne(filter: Record<string, unknown>) {
      const found = docs.get(requiredText(filter._id)) ?? null;
      return { lean: async () => (found ? { ...found } : null) };
    },
    async updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) {
      const id = requiredText(filter._id);
      const existing = docs.get(id);
      if (!existing && !options?.upsert) return { matchedCount: 0, modifiedCount: 0 };
      if (!existing) {
        docs.set(id, { _id: id, ...recordOf(update.$set) });
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      if (filter.$or) {
        const clauses = listOf(filter.$or).map(recordOf);
        const sanctionedAt = existing.sanctionedAt;
        const allowed = clauses.some(clause => {
          if ("sanctionedAt" in clause && clause.sanctionedAt === null) return sanctionedAt === null || sanctionedAt === undefined;
          const lte = valueAt(clause.sanctionedAt, "$lte");
          return lte instanceof Date && sanctionedAt instanceof Date && sanctionedAt.getTime() <= lte.getTime();
        });
        if (!allowed) return { matchedCount: 1, modifiedCount: 0 };
      }
      Object.assign(existing, update.$set);
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
}

function harness(options: {
  guardEnabled?: boolean;
  guardUnavailable?: boolean;
  claimFails?: boolean;
  raidConfirmed?: boolean;
  ownerId?: string | null;
  approvals?: ReturnType<typeof permissionRequestStore>;
  liftBan?: (targetId: string) => Promise<boolean>;
} = {}) {
  const removedRoles: string[] = [];
  const liftedBans: string[] = [];
  const published: string[] = [];
  const audits: Array<{ action: string; details: string }> = [];
  const model = windowModel();
  const approvals = options.approvals ?? permissionRequestStore();
  const requests = createPermissionRequestRepository(approvals, silentFailures);

  const logged: string[] = [];
  const deps: MassModerationDeps = {
    retrySanctionLater: async () => undefined,
    MassModerationModel: options.claimFails
      ? { findOne: filter => model.findOne(filter), updateOne: async (filter, update, settings) => {
        if (filter.$or) throw new Error("Mongo picat");
        return model.updateOne(filter, update, settings);
      } }
      : model,
    logger: (level, _scope, message) => { logged.push(`${level}: ${message}`); },
    gate: {
      readSituation: async () => ({
        guardEnabled: options.guardEnabled ?? true,
        raidConfirmed: options.raidConfirmed ?? false,
        unavailable: options.guardUnavailable ?? false
      }),
      consumeApprovals: (guildId, actorId, slices) =>
        requests.consumeAll(
          guildId,
          "moderation-mass",
          actorId,
          slices.map(slice => ({ target: actorId, action: slice.action, amount: slice.amount })),
          new Date(NOW)
        )
    },
    publish: async (_guildId, message) => { published.push(message); },
    recordAudit: async (_guildId, entry) => { audits.push({ action: entry.action, details: entry.details }); },  };

  const guild = moduleContext<MassModerationGuild>({
    id: "g1",
    ownerId: options.ownerId === undefined ? "owner-1" : options.ownerId,
    botHighestRolePosition: 10,
    everyoneRoleId: "everyone",
    resolveActor: async () => ({
      roles: [{ id: "role-mod", name: "Moderator", position: 5, managed: false, elevated: true }],
      removeRoles: async (ids: readonly string[]) => { removedRoles.push(...ids); }
    }),
    liftBan: async (targetId: string) => {
      if (options.liftBan) return options.liftBan(targetId);
      liftedBans.push(targetId);
      return true;
    }
  });

  return { runtime: createMassModerationRuntime(deps), guild, removedRoles, liftedBans, published, audits, model, approvals, logged };
}

function event(targetId: string, action: "kick" | "ban", offsetMs = 0): MassModerationEvent {
  return { auditId: `a-${targetId}`, targetId, action, at: new Date(NOW + offsetMs) };
}

test("fereastra pastreaza doar evenimentele din ultimele 5 minute", () => {
  const events = [event("u1", "kick", -6 * 60_000), event("u2", "kick", -60_000), event("u3", "ban", 0)];

  const recent = eventsAround(events, new Date(NOW));

  assert.deepEqual(recent.map(entry => entry.targetId), ["u2", "u3"]);
  assert.equal(breachesThreshold(recent), false, "doua persoane distincte nu ating pragul");
  assert.equal(breachesThreshold([...recent, event("u4", "ban")]), true);
});

test("ban-urile sunt numarate dupa ora lor, in orice ordine s-ar afla autorii, fara sa largeasca cele 5 minute", async () => {
  const order = async (...minutes: number[]) => {
    const setup = harness();
    const kinds: string[] = [];
    for (const minute of minutes) {
      const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: `a${minute}`, targetId: `u${minute}`, action: "ban", at: NOW + minute * 60_000 });
      kinds.push(outcome.kind);
    }
    return kinds;
  };

  assert.deepEqual(await order(4.9, 0, 2), ["below-threshold", "below-threshold", "sanctioned"]);
  assert.deepEqual(await order(5.5, 4, 1), ["below-threshold", "below-threshold", "sanctioned"]);
  assert.deepEqual(await order(8, 4, 0), ["below-threshold", "below-threshold", "below-threshold"]);
});

test("aceeasi tinta lovita de mai multe ori nu atinge pragul de persoane distincte", () => {
  const events = [event("u1", "kick"), event("u1", "ban"), event("u1", "kick")];

  assert.deepEqual(distinctTargets(events), ["u1"]);
  assert.equal(breachesThreshold(events), false);
});

test("sub prag nu se intampla nimic", async () => {
  const setup = harness();

  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "kick", at: NOW });
  const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a2", targetId: "u2", action: "kick", at: NOW });

  assert.deepEqual(outcome, { kind: "below-threshold", distinct: 2 });
  assert.deepEqual(setup.removedRoles, []);
});

test("trei persoane distincte in 5 minute fara aprobare => sanctiune, ban-uri ridicate si incident", async () => {
  const setup = harness();

  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "ban", at: NOW });
  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a2", targetId: "u2", action: "ban", at: NOW });
  const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a3", targetId: "u3", action: "kick", at: NOW });

  assert.equal(outcome.kind, "sanctioned");
  assert.deepEqual(setup.removedRoles, ["role-mod"]);
  assert.deepEqual(setup.liftedBans, ["u1", "u2"], "doar ban-urile se pot anula; kick-ul nu");
  assert.equal(setup.audits[0]?.action, "mass-moderation-sanctioned");
  assert.match(setup.published[0] ?? "", /3 persoane distincte/);
  assert.match(setup.published[0] ?? "", /reinvitati manual/);
});

test("acelasi eveniment din Audit Log raportat de doua ori nu umfla contorul", async () => {
  const setup = harness();

  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "kick", at: NOW });
  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "kick", at: NOW });
  const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a2", targetId: "u2", action: "kick", at: NOW });

  assert.deepEqual(outcome, { kind: "below-threshold", distinct: 2 });
});

test("doi moderatori diferiti au ferestre separate", async () => {
  const setup = harness();

  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "kick", at: NOW });
  await setup.runtime.handleModerationAction(setup.guild, "mod-2", { auditId: "a2", targetId: "u2", action: "kick", at: NOW });
  const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a3", targetId: "u3", action: "kick", at: NOW });

  assert.deepEqual(outcome, { kind: "below-threshold", distinct: 2 }, "actiunile altui moderator nu se aduna la contorul primului");
});

test("ownerul serverului poate modera in masa fara aprobare", async () => {
  const setup = harness();

  for (const target of ["u1", "u2", "u3"]) {
    const outcome = await setup.runtime.handleModerationAction(setup.guild, "owner-1", { auditId: `a-${target}`, targetId: target, action: "ban", at: NOW });
    assert.equal(outcome.kind, "allowed-owner");
  }
  assert.deepEqual(setup.removedRoles, []);
});

test("o aprobare moderation-mass acopera actiunea si reseteaza fereastra", async () => {
  const approvals = permissionRequestStore();
  const repository = createPermissionRequestRepository(approvals, silentFailures);
  await repository.create({
    requestId: "req-1", guildId: "g1", type: "moderation-mass", requesterId: "mod-1",
    target: "mod-1", action: "ban", amount: 5, reason: "curatare conturi spam"
  }, new Date(NOW - 60_000));
  await repository.resolve("g1", "req-1", "approved", "owner-1", { target: "mod-1", action: "ban", amount: 5 }, new Date(NOW - 60_000));

  const setup = harness({ approvals });
  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "ban", at: NOW });
  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a2", targetId: "u2", action: "ban", at: NOW });
  const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a3", targetId: "u3", action: "ban", at: NOW });

  assert.equal(outcome.kind, "allowed-approval");
  assert.deepEqual(setup.removedRoles, []);
  assert.deepEqual(setup.liftedBans, []);
  assert.equal(itemAt(approvals.records, 0).status, "used");
});

test("o aprobare pentru mai putine persoane decat au fost lovite nu acopera actiunea", async () => {
  const approvals = permissionRequestStore();
  const repository = createPermissionRequestRepository(approvals, silentFailures);
  await repository.create({
    requestId: "req-1", guildId: "g1", type: "moderation-mass", requesterId: "mod-1",
    target: "mod-1", action: "ban", amount: 2, reason: "doua conturi"
  }, new Date(NOW - 60_000));
  await repository.resolve("g1", "req-1", "approved", "owner-1", { target: "mod-1", action: "ban", amount: 2 }, new Date(NOW - 60_000));

  const setup = harness({ approvals });
  for (const target of ["u1", "u2", "u3"]) {
    await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: `a-${target}`, targetId: target, action: "ban", at: NOW });
  }

  assert.deepEqual(setup.removedRoles, ["role-mod"], "aprobarea pentru 2 nu acopera 3 persoane");
});

test("cu moderation-guard oprit, moderarea in masa nu produce sanctiune", async () => {
  const setup = harness({ guardEnabled: false });

  for (const target of ["u1", "u2", "u3"]) {
    const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: `a-${target}`, targetId: target, action: "ban", at: NOW });
    assert.equal(outcome.kind, "guard-disabled");
  }
  assert.deepEqual(setup.removedRoles, []);
});

test("in timpul unui raid confirmat, moderarea in masa e treaba anti-raid", async () => {
  const setup = harness({ raidConfirmed: true });

  const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "ban", at: NOW });

  assert.equal(outcome.kind, "raid-active");
});

test("acelasi autor nu este sanctionat de doua ori pentru aceeasi fereastra", async () => {
  const setup = harness();

  for (const target of ["u1", "u2", "u3"]) {
    await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: `a-${target}`, targetId: target, action: "ban", at: NOW });
  }
  const again = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a-u4", targetId: "u4", action: "ban", at: NOW });

  assert.equal(again.kind, "already-sanctioned");
  assert.deepEqual(setup.removedRoles, ["role-mod"], "rolurile se elimina o singura data");
  assert.equal(setup.published.filter(body => /a moderat in masa fara aprobare/.test(body)).length, 1, "un singur incident per fereastra");
  assert.match(setup.published[1] ?? "", /a mai dat un ban dupa sanctiunea/);
});

test("un ban care nu poate fi ridicat este raportat explicit", async () => {
  const setup = harness({ liftBan: async targetId => targetId !== "u2" });

  for (const target of ["u1", "u2", "u3"]) {
    await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: `a-${target}`, targetId: target, action: "ban", at: NOW });
  }

  assert.match(setup.published[0] ?? "", /2 ban-uri ridicate, 1 NU au putut fi ridicate/);
});

async function seedApprovals(entries: readonly { id: string; action: string; amount: number }[]) {
  const approvals = permissionRequestStore();
  const repository = createPermissionRequestRepository(approvals, silentFailures);
  for (const entry of entries) {
    await repository.create({
      requestId: entry.id, guildId: "g1", type: "moderation-mass", requesterId: "mod-1",
      target: "mod-1", action: entry.action, amount: entry.amount, reason: "curatare planificata"
    }, new Date(NOW - 60_000));
    await repository.resolve("g1", entry.id, "approved", "owner-1",
      { target: "mod-1", action: entry.action, amount: entry.amount }, new Date(NOW - 60_000));
  }
  return approvals;
}

async function mixedWindow(setup: ReturnType<typeof harness>) {
  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "ban", at: NOW });
  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a2", targetId: "u2", action: "ban", at: NOW });
  return setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a3", targetId: "u3", action: "kick", at: NOW });
}

test("o aprobare de ban nu acopera si kick-urile din acelasi lot (F-46)", async () => {
  const approvals = await seedApprovals([{ id: "req-ban", action: "ban", amount: 5 }]);
  const setup = harness({ approvals });

  const outcome = await mixedWindow(setup);

  assert.notEqual(outcome.kind, "allowed-approval", "actiunea dominanta lasa celalalt tip sa treaca nesupravegheat");
  assert.deepEqual(setup.removedRoles, ["role-mod"], "partea neaprobata a lotului duce la sanctiune");
});

test("un lot mixt e acoperit doar cu aprobare pentru fiecare tip (F-46)", async () => {
  const approvals = await seedApprovals([
    { id: "req-ban", action: "ban", amount: 2 },
    { id: "req-kick", action: "kick", amount: 1 }
  ]);
  const setup = harness({ approvals });

  const outcome = await mixedWindow(setup);

  assert.equal(outcome.kind, "allowed-approval");
  assert.deepEqual(setup.removedRoles, []);
  assert.equal(approvals.records.filter(record => record.status === "used").length, 2);
});

test("cantitatea se numara per tip, nu pe tot lotul (F-46)", async () => {
  const approvals = await seedApprovals([
    { id: "req-ban", action: "ban", amount: 1 },
    { id: "req-kick", action: "kick", amount: 1 }
  ]);
  const setup = harness({ approvals });

  const outcome = await mixedWindow(setup);

  assert.notEqual(outcome.kind, "allowed-approval", "doua ban-uri nu incap intr-o aprobare de un ban, chiar daca totalul lotului ar parea acoperit");
});

test("aceeasi tinta lovita de doua ori nu consuma cantitate dubla (F-46)", () => {
  const slices = approvalSlices([
    { auditId: "a1", targetId: "u1", action: "ban", at: new Date(NOW) },
    { auditId: "a2", targetId: "u1", action: "ban", at: new Date(NOW) },
    { auditId: "a3", targetId: "u2", action: "kick", at: new Date(NOW) }
  ]);

  assert.deepEqual(slices, [
    { action: "ban", targets: ["u1"] },
    { action: "kick", targets: ["u2"] }
  ]);
});

test("cand o felie ramane neacoperita, aprobarea celeilalte NU se consuma (review PR #988)", async () => {
  const approvals = await seedApprovals([{ id: "req-ban", action: "ban", amount: 5 }]);
  const setup = harness({ approvals });

  await mixedWindow(setup);

  assert.equal(itemAt(approvals.records, 0).status, "approved",
    "altfel aprobarea de ban se pierde definitiv, desi ban-urile ei sunt ridicate de rollback in aceeasi trecere");
  assert.equal(itemAt(approvals.records, 0).usedAt ?? null, null);
});

test("aprobarea neconsumata ramane folosibila la o incercare corecta ulterioara (review PR #988)", async () => {
  const approvals = await seedApprovals([{ id: "req-ban", action: "ban", amount: 5 }]);
  const primul = harness({ approvals });
  await mixedWindow(primul);

  const alDoilea = harness({ approvals });
  await alDoilea.runtime.handleModerationAction(alDoilea.guild, "mod-1", { auditId: "b1", targetId: "v1", action: "ban", at: NOW });
  await alDoilea.runtime.handleModerationAction(alDoilea.guild, "mod-1", { auditId: "b2", targetId: "v2", action: "ban", at: NOW });
  const outcome = await alDoilea.runtime.handleModerationAction(alDoilea.guild, "mod-1", { auditId: "b3", targetId: "v3", action: "ban", at: NOW });

  assert.equal(outcome.kind, "allowed-approval", "o revendicare esuata nu are voie sa arda aprobarea");
  assert.equal(itemAt(approvals.records, 0).status, "used");
});

test("cand toate feliile sunt acoperite, revendicarea nu lasa niciun claim in urma (review PR #988)", async () => {
  const approvals = await seedApprovals([
    { id: "req-ban", action: "ban", amount: 2 },
    { id: "req-kick", action: "kick", amount: 1 }
  ]);
  const setup = harness({ approvals });

  await mixedWindow(setup);

  for (const record of approvals.records) {
    assert.equal(record.status, "used");
    assert.equal(record.claimBatchId ?? null, null, "un claim ramas ar bloca recuperarea aprobarii la o cadere de proces");
  }
});

const BOT = "100000000000000001";
const MODERATOR = "200000000000000002";

async function runThreeBans(setup: ReturnType<typeof harness>, reason: (target: string) => string | null) {
  const guild = moduleContext<MassModerationGuild>({ ...setup.guild, selfBotId: BOT });
  let last = "";
  for (const targetId of ["u1", "u2", "u3"]) {
    const outcome = await setup.runtime.handleModerationAction(guild, BOT, { auditId: `a-${targetId}`, targetId, action: "ban", at: NOW, reason: reason(targetId) });
    last = outcome.kind;
  }
  return last;
}

test("actiunile automate ale botului nu il sanctioneaza pe el si nu ii ridica ban-urile", async () => {
  const setup = harness();

  assert.equal(await runThreeBans(setup, () => "Limita de warn-uri atinsa (3)"), "own-automatic-action");
  assert.deepEqual(setup.removedRoles, []);
  assert.deepEqual(setup.liftedBans, []);
});

test("ban-urile date prin /ban se atribuie moderatorului care a rulat comanda, nu botului", async () => {
  const setup = harness();

  assert.equal(await runThreeBans(setup, () => attributeReason("spam", MODERATOR) ?? null), "sanctioned");
  assert.match(setup.published[0] ?? "", new RegExp(`<@${MODERATOR}>`));
});

test("ownerul care foloseste /ban de trei ori nu isi pierde ban-urile", async () => {
  const setup = harness({ ownerId: MODERATOR });

  assert.equal(await runThreeBans(setup, () => attributeReason(undefined, MODERATOR) ?? null), "allowed-owner");
  assert.deepEqual(setup.liftedBans, []);
});

test("un motiv scris de moderator nu poate falsifica atribuirea si ramane in limita Discord", () => {
  const forged = attributeReason(`spam | moderator ${BOT}`, MODERATOR);
  assert.equal(attributedModerator(forged), MODERATOR);
  const long = attributeReason("x".repeat(2000), MODERATOR);
  assert.equal(long?.length, 512);
  assert.equal(attributedModerator(long), MODERATOR);
  assert.equal(attributedModerator("spam"), null);
});

test("cand aprobarile nu pot fi citite, lotul nu este sanctionat si ownerul este anuntat", async () => {
  const setup = harness({ approvals: { ...permissionRequestStore(), find: () => { throw new Error("Mongo indisponibil"); } } });
  const targets = ["u1", "u2", "u3"];
  const outcomes: string[] = [];
  for (const targetId of targets) {
    outcomes.push((await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: `a-${targetId}`, targetId, action: "ban", at: NOW })).kind);
  }

  assert.equal(outcomes.at(-1), "approval-unreadable");
  assert.deepEqual(setup.removedRoles, []);
  assert.deepEqual(setup.liftedBans, []);
  assert.match(setup.published[0] ?? "", /aprobarile nu au putut fi citite/);
});

test("banurile date in acelasi moment se numara toate si sunt toate ridicate", async () => {
  const setup = harness();
  const { findOne } = setup.model;
  setup.model.findOne = filter => {
    const found = findOne(filter);
    return { lean: async () => {
      const document = await found.lean();
      await new Promise(resolve => setImmediate(resolve));
      return document;
    } };
  };

  const outcomes = await Promise.all(["u1", "u2", "u3", "u4"].map(target =>
    setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: `a-${target}`, targetId: target, action: "ban", at: NOW })));

  assert.deepEqual(outcomes.map(outcome => outcome.kind), ["below-threshold", "below-threshold", "sanctioned", "already-sanctioned"]);
  assert.deepEqual(setup.removedRoles, ["role-mod"]);
  assert.deepEqual(setup.liftedBans, ["u1", "u2", "u3", "u4"], "banul dat dupa sanctiune nu ramane activ");
  assert.match(setup.published[1] ?? "", /<@u4> a fost ridicat/);
});

test("setarile care nu pot fi citite nu trec drept protectie oprita", async () => {
  const setup = harness({ guardEnabled: false, guardUnavailable: true });

  const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "ban", at: NOW });

  assert.deepEqual(outcome, { kind: "guard-unavailable" });
  assert.match(setup.logged.join("\n"), /ERROR: Setarile guard-ului nu au putut fi citite/);
});

test("daca marcarea sanctiunii esueaza, autorul e sanctionat si toate ban-urile sunt ridicate", async () => {
  const setup = harness({ claimFails: true });

  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a1", targetId: "u1", action: "ban", at: NOW });
  await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a2", targetId: "u2", action: "ban", at: NOW });
  const outcome = await setup.runtime.handleModerationAction(setup.guild, "mod-1", { auditId: "a3", targetId: "u3", action: "ban", at: NOW });

  assert.equal(outcome.kind, "sanctioned");
  assert.deepEqual(setup.removedRoles, ["role-mod"]);
  assert.deepEqual(setup.liftedBans, ["u1", "u2", "u3"]);
});
