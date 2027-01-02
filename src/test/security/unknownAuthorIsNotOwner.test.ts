import test from "node:test";
import assert from "node:assert/strict";

import { madeByOwner } from "../../features/anti-raid/ownerChangeProof.js";
import { isTrustedAuthor } from "../../features/moderation-guard/guardedChangeReview.js";
import { createFailureLog } from "../../shared/failureLog.js";

const at = 1_800_000_000_000;

function ownerMade(ownerId: string | null, executorId: string | null): Promise<boolean> {
  const entry = { id: "1", action: 10, targetId: "canal", executorId, createdTimestamp: at, changes: [] };
  const guild = { id: "server", ownerId, fetchAuditLogs: async () => ({ entries: new Map([["1", entry]]) }) };
  return madeByOwner({ guild, ownerId, resourceId: "canal", at, wait: async () => undefined, failures: createFailureLog(() => undefined, "TEST") }, "channel", "created");
}

test("o schimbare cu autor necunoscut nu este socotita a ownerului, nici cand ownerul este necunoscut", async () => {
  assert.equal(await ownerMade(null, null), false);
  assert.equal(await ownerMade("owner", null), false);
  assert.equal(await ownerMade(null, "atacator"), false);
  assert.equal(await ownerMade("owner", "owner"), true);
});

test("un autor necunoscut nu este de incredere, nici cand ownerul sau botul sunt necunoscuti", () => {
  assert.equal(isTrustedAuthor({ ownerId: null, selfBotId: null }, null), false);
  assert.equal(isTrustedAuthor({ ownerId: "owner", selfBotId: null }, "owner"), true);
  assert.equal(isTrustedAuthor({ ownerId: null, selfBotId: "bot" }, "bot"), true);
});
