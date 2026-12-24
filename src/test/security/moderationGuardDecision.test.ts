import test from "node:test";
import assert from "node:assert/strict";

import { MODERATION_GUARD_TYPES } from "../../features/command-security/permissions-and-delegation/moderationGuardDecision.js";
import { PERMISSION_REQUEST_TYPES, normalizePermissionName, scopeMatchesApproval } from "../../features/command-security/permissions-and-delegation/permissionRequestTypes.js";
test("moderation-guard acopera exact cele sase tipuri din specificatie", () => {
  assert.deepEqual([...MODERATION_GUARD_TYPES].sort(), [...PERMISSION_REQUEST_TYPES].sort());
});
test("aprobarea acopera permisiunea indiferent de forma in care e scrisa", () => {
  const record = {
    _id: "r", guildId: "g1", type: "permission-grant" as const, requesterId: "u1", reason: "",
    status: "approved" as const, requestedAt: new Date(), target: "role-1", action: "grant",
    approvedPermissions: ["BanMembers"]
  };

  assert.equal(scopeMatchesApproval(record, { target: "role-1", action: "grant", permissions: ["Ban Members"] }), true,
    "eticheta interna 'Ban Members' si numele Discord 'BanMembers' sunt aceeasi permisiune");
  assert.equal(scopeMatchesApproval(record, { target: "role-1", action: "grant", permissions: ["ban_members"] }), true);
  assert.equal(scopeMatchesApproval(record, { target: "role-1", action: "grant", permissions: ["Administrator"] }), false,
    "normalizarea nu are voie sa faca doua permisiuni diferite sa se confunde");
  assert.equal(normalizePermissionName("Manage Webhooks"), normalizePermissionName("ManageWebhooks"));
});
