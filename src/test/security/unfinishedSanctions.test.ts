import test from "node:test";
import assert from "node:assert/strict";

import { describeSanctionOutcome, type SanctionServer } from "../../features/moderation-guard/elevatedRoleSanction.js";
import { sanctionRefusedChange } from "../../features/moderation-guard/guardedChangeReview.js";
import { retryUnfinishedSanctions } from "../../features/moderation-guard/unfinishedSanctionRetry.js";
import type { UnfinishedSanction } from "../../features/moderation-guard/unfinishedSanctions.js";
import { resolveSanctionActor } from "../../app/runtime/sanctionActorAdapter.js";

const ADMIN = { id: "r1", name: "Admin", position: 3, managed: false, elevated: true };

function server(state: { down: boolean; held: boolean }): SanctionServer {
  return {
    botHighestRolePosition: 10, everyoneRoleId: "g1",
    async resolveActor() {
      if (state.down) throw new Error("503");
      return { roles: state.held ? [ADMIN] : [], removeRoles: async () => { state.held = false; } };
    }
  };
}

const refused = { kind: "refused", actorId: "mod-1", approvalReadable: true } as const;

test("o sanctiune intrerupta de Discord este tinuta minte si terminata mai tarziu", async () => {
  const state = { down: true, held: true };
  const kept: UnfinishedSanction[] = [];
  const outcome = await sanctionRefusedChange(refused, {
    logger: () => undefined,
    guildId: "g1", scope: "TEST", reason: "motiv", server: server(state), retryLater: async (_guildId, sanction) => { kept.push(sanction); }
  });
  assert.deepEqual(kept, [{ actorId: "mod-1", reason: "motiv" }]);
  assert.match(describeSanctionOutcome(outcome), /timp de 24 de ore/);

  const published: string[] = [];
  const deps = { logger: () => undefined,
    sanctions: { list: async () => [...kept], finish: async () => { kept.length = 0; } },
    sanctionServer: async () => server(state),
    publish: async (_guildId: string, message: string) => { published.push(message); }
  };
  assert.equal(await retryUnfinishedSanctions("g1", deps), false);
  assert.equal(kept.length, 1, "cat Discord nu raspunde, sanctiunea ramane de terminat");
  assert.deepEqual(published, []);

  state.down = false;
  assert.equal(await retryUnfinishedSanctions("g1", deps), true);
  assert.equal(state.held, false);
  assert.equal(kept.length, 0);
  assert.match(published.join(), /mod-1.*Admin/s);
  await retryUnfinishedSanctions("g1", deps);
  assert.equal(published.length, 1);
});

test("o sanctiune terminata sau una care nu se poate salva nu promite o reluare", async () => {
  const finished = await sanctionRefusedChange(refused, { logger: () => undefined, guildId: "g1", scope: "TEST", reason: "motiv", server: server({ down: false, held: true }), retryLater: async () => assert.fail("nu era nevoie") });
  assert.equal(finished.retriedLater, false);
  const unsaved = await sanctionRefusedChange(refused, { logger: () => undefined, guildId: "g1", scope: "TEST", reason: "motiv", server: server({ down: true, held: true }), retryLater: async () => { throw new Error("Mongo"); } });
  assert.doesNotMatch(describeSanctionOutcome(unsaved), /24 de ore/);
});

test("un om plecat de pe server nu este confundat cu Discord care nu raspunde", async () => {
  const guildFailingWith = (error: unknown) => ({ members: { fetch: async () => { throw error; } } });
  assert.equal(await resolveSanctionActor(guildFailingWith(Object.assign(new Error("Unknown Member"), { code: 10007 })), "mod-1"), null);
  await assert.rejects(resolveSanctionActor(guildFailingWith(Object.assign(new Error("503"), { code: 0 })), "mod-1"));
});
