import test from "node:test";
import assert from "node:assert/strict";

import { applyWarnLimitBan } from "../../features/command-security/guards/warnLimitBan.js";

const announced = (_reason: string, ban: () => Promise<unknown>) => ban();

function membersWith(member: unknown, options: { banFails?: boolean } = {}) {
  const banned: string[] = [];
  return {
    banned,
    members: {
      fetch: async () => { if (member === null) throw new Error("Unknown Member"); return member; },
      ban: async (userId: string) => { if (options.banFails) throw new Error("Missing Permissions"); banned.push(userId); }
    }
  };
}

test("limita de warn-uri il baneaza si pe cel care a iesit deja de pe server", async () => {
  const setup = membersWith(null);
  assert.equal(await applyWarnLimitBan(setup.members, "u1", 3, 3, announced), "applied");
  assert.deepEqual(setup.banned, ["u1"]);
});

test("sub limita sau cu limita oprita nu se baneaza nimeni", async () => {
  const setup = membersWith({ bannable: true });
  assert.equal(await applyWarnLimitBan(setup.members, "u1", 3, 2, announced), "not-reached");
  assert.equal(await applyWarnLimitBan(setup.members, "u1", 0, 9, announced), "not-reached");
  assert.deepEqual(setup.banned, []);
});

test("un membru peste rolul botului sau un refuz Discord este raportat ca esec", async () => {
  const above = membersWith({ bannable: false });
  assert.equal(await applyWarnLimitBan(above.members, "u1", 3, 3, announced), "failed");
  assert.deepEqual(above.banned, []);
  assert.equal(await applyWarnLimitBan(membersWith({ bannable: true }, { banFails: true }).members, "u1", 3, 3, announced), "failed");
  assert.equal(await applyWarnLimitBan(undefined, "u1", 3, 3, announced), "failed");
});
