import test from "node:test";
import assert from "node:assert/strict";

import { parsePermissionList } from "../../features/command-security/permissions-and-delegation/permissionRequestApproval.js";
import { validatePermissionRequest } from "../../features/command-security/permissions-and-delegation/permissionRequestValidation.js";

const ID = "123456789012345678";
const base = { reason: "integrare", amount: null, permissions: [], botId: null, duration: "" };

test("tinta aleasa ca mentiune (exemplul din catalog) devine ID-ul resursei", () => {
  for (const target of [`<#${ID}>`, ID]) {
    const result = validatePermissionRequest({ ...base, type: "webhook", target, action: "create", botId: `<@${ID}>` });
    assert.equal(result.ok && result.value.target, ID);
    assert.equal(result.ok && result.value.botId, ID);
  }
  for (const target of [`<@&${ID}>`, `<@${ID}>`, `<@!${ID}>`]) {
    const result = validatePermissionRequest({ ...base, type: "permission-grant", target, action: "grant", permissions: ["ManageRoles"] });
    assert.equal(result.ok && result.value.target, ID);
  }
  assert.equal(validatePermissionRequest({ ...base, type: "webhook", target: "#anunturi", action: "create" }).ok, false);
});

test("permisiunile se pot scrie cu numele afisat de Discord, separate prin virgula sau spatiu", () => {
  assert.deepEqual(parsePermissionList("Manage Roles, Ban Members"), ["Manage Roles", "Ban Members"]);
  assert.deepEqual(parsePermissionList("manage roles ban members Administrator"), ["manage roles", "ban members", "Administrator"]);
  assert.deepEqual(parsePermissionList("ManageRoles+BanMembers KickMembers"), ["ManageRoles", "BanMembers", "KickMembers"]);
  const result = validatePermissionRequest({
    ...base, type: "permission-grant", target: ID, action: "grant", permissions: parsePermissionList("Manage Roles, Ban Members")
  });
  assert.deepEqual(result.ok && result.value.permissions, ["banmembers", "manageroles"]);
});
