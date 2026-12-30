import { silentFailures } from "./silentFailures.js";
import test from "node:test";
import assert from "node:assert/strict";

import { decideAdminAccess } from "../features/admin-access/adminAccessPolicy.js";
import { createModerationGuardGate } from "../features/permission-delegation/moderationGuardGate.js";

test("decideAdminAccess nu permite discord-admin sau rol configurat pe comenzi owner-only", () => {
  assert.deepEqual(
    decideAdminAccess({
      inGuild: true,
      ownerOnlyCommand: true,
      isGuildOwner: true,
      isDiscordAdmin: false,
      configuredRoleMatches: false
    }),
    { outcome: "allow", grantedBy: "guild-owner" }
  );
  assert.deepEqual(
    decideAdminAccess({
      inGuild: true,
      ownerOnlyCommand: true,
      isGuildOwner: false,
      isDiscordAdmin: true,
      configuredRoleMatches: true
    }),
    { outcome: "needs-global-code" }
  );
});

test("moderationGuardGate marcheaza unavailable la eroare de citire setari", async () => {
  const gate = createModerationGuardGate({ failures: silentFailures,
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
