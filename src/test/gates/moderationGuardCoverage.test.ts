import test from "node:test";
import assert from "node:assert/strict";

import { MODERATION_GUARD_TYPES } from "../../features/moderation-guard/moderationGuardDecision.js";
import { MODERATION_GUARD_ENFORCERS, enforcerFor, typesWithoutEnforcer } from "./moderationGuardEnforcers.js";
import { refusedDelegation } from "../../features/permission-delegation/delegationAuthorization.js";
import { calls, loadModule } from "./sourceStructureQueries.js";

test("fiecare tip din MODERATION_GUARD_TYPES are un enforcer real, nu doar o valoare in enum", () => {
  assert.deepEqual(
    typesWithoutEnforcer(),
    [],
    "un tip fara runtime e exact problema pe care auditul o numeste F-10: /start moderation-guard raporteaza ca a pornit protectii inexistente"
  );
  for (const type of MODERATION_GUARD_TYPES) {
    const enforcer = enforcerFor(type);
    assert.equal(typeof enforcer?.factory, "function", `enforcer-ul pentru ${type} nu e o fabrica apelabila`);
  }
});

test("registrul de enforceri nu contine tipuri inventate si nu se dubleaza", () => {
  const declared = MODERATION_GUARD_ENFORCERS.map(enforcer => enforcer.type);
  assert.deepEqual([...new Set(declared)], declared, "acelasi tip nu poate avea doi enforceri");
  for (const type of declared) {
    assert.ok(MODERATION_GUARD_TYPES.includes(type), `${type} nu e o subprotectie declarata a moderation-guard`);
  }
});

const GUILD = { id: "g1", ownerId: "owner-1", members: { me: { id: "self-bot" } } };

function delegationReview(situation: { guardEnabled: boolean; raidConfirmed: boolean; unavailable?: boolean }, approval: { _id: string } | null = null) {
  const consumed: string[] = [];
  const guard = {
    readSituation: async () => situation,
    consumeApproval: async (_guildId: string, actorId: string) => { consumed.push(actorId); return approval; }
  };
  return { consumed, refused: (actorId: string | null) => refusedDelegation({ logger: () => undefined, guard }, GUILD, actorId, ["Ban Members"], "role-1") };
}

const ON = { guardEnabled: true, raidConfirmed: false };
const IN_RAID = { guardEnabled: true, raidConfirmed: true };

test("o delegare fara aprobare este refuzata, iar aprobarea se incearca o singura data", async () => {
  const review = delegationReview(ON);
  assert.deepEqual(await review.refused("mod-1"), { kind: "refused", actorId: "mod-1", approvalReadable: true, duringRaid: false });
  assert.deepEqual(review.consumed, ["mod-1"]);
});

test("cu poarta oprita nu se corecteaza nimic, iar in raid refuzul este marcat pentru incident", async () => {
  assert.equal(await delegationReview({ guardEnabled: false, raidConfirmed: false }).refused("mod-1"), null);
  assert.equal((await delegationReview(IN_RAID).refused("mod-1"))?.duringRaid, true);
});

test("o delegare aprobata trece si in timpul unui raid", async () => {
  assert.equal(await delegationReview(IN_RAID, { _id: "req-1" }).refused("mod-1"), null);
});

test("ownerul si botul trec chiar daca setarile nu pot fi citite, iar pentru altcineva esecul se raporteaza", async () => {
  const review = delegationReview({ guardEnabled: false, raidConfirmed: false, unavailable: true });
  assert.equal(await review.refused("owner-1"), null);
  assert.equal(await review.refused("self-bot"), null);
  await assert.rejects(review.refused("mod-1"), /au ramas neverificate/);
});

test("fara poarta configurata, delegarea nu poate fi aprobata", async () => {
  assert.equal((await refusedDelegation({ logger: () => undefined, guard: { readSituation: async () => ({ guardEnabled: true, raidConfirmed: false }), consumeApproval: async () => null } }, GUILD, "mod-1", ["Ban Members"], "role-1"))?.kind, "refused");
});

test("un actor neidentificat nu poate consuma o aprobare", async () => {
  const review = delegationReview(ON, { _id: "req-1" });
  assert.equal((await review.refused(null))?.actorId, null);
  assert.deepEqual(review.consumed, []);
});

test("toate cele sase subprotectii sanctioneaza autorul (audit F-45)", () => {
  const sanctioning = MODERATION_GUARD_ENFORCERS.filter(enforcer => enforcer.sanctionsAuthor).map(enforcer => enforcer.type);

  assert.deepEqual(
    [...sanctioning].sort(),
    ["bot-add", "moderation-mass", "permission-grant", "protected-resource-change", "server-structure", "webhook"],
    "daca o subprotectie pierde sanctiunea autorului, autorul compromis isi pastreaza capacitatea de a repeta actiunea"
  );
});

test("toate protectiile decid si sanctioneaza prin aceeasi cale", () => {
  const callees = (...path: string[]) => new Set(calls(loadModule(...path)).map(call => call.callee));
  assert.ok(callees("features", "moderation-guard", "guardedChangeReview.ts").has("executeElevatedRoleSanction"));
  const delegation = callees("features", "permission-delegation", "delegationAuthorization.ts");
  assert.ok(delegation.has("decideChange") && delegation.has("sanctionRefusedChange"));

  for (const enforcer of MODERATION_GUARD_ENFORCERS) {
    for (const name of enforcer.modules) {
      const used = callees("features", `${name}.ts`);
      const decides = used.has("decideChange") || used.has("refusedDelegation");
      const sanctions = used.has("sanctionRefusedChange") || used.has("correctDelegation");
      assert.deepEqual([decides, sanctions], [true, enforcer.sanctionsAuthor], `${name} (${enforcer.type}) nu trece prin guardedChangeReview`);
      assert.ok(!used.has("executeElevatedRoleSanction") && !used.has("lookupApproval"), `${name} ocoleste calea comuna`);
    }
  }
});
