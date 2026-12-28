import test from "node:test";
import assert from "node:assert/strict";

import { decodeRaidSnapshot, decodeRecoveryOperations, decodeRemaps } from "../../features/command-security/anti-raid/raidSnapshotDecoder.js";

const CAPTURED = new Date("2026-01-01T00:00:00.000Z");

const COMPLETE = {
  version: 1,
  capturedAt: CAPTURED,
  channels: [{
    channelId: "c1", name: "general", channelType: 0, parentId: null, position: 2, topic: null, nsfw: false, rateLimitPerUser: 5, bitrate: 64000, userLimit: 10,
    overwrites: [{ id: "r1", type: 0, allow: "1024", deny: "0" }]
  }],
  roles: [{ roleId: "r1", name: "mod", permissions: "8", position: 3, color: 1, hoist: true, mentionable: false, managed: false }],
  webhooks: [{ webhookId: "w1", channelId: "c1", name: "hook", avatar: null }],
  invites: [{ code: "abc", channelId: "c1", inviterId: null, maxAge: 0, maxUses: 0, temporary: false }],
  protections: {
    moderationGuardEnabled: true, antiRaidEnabled: true, antiRaidDryRunEnabled: false,
    threatProtectionEnabled: true, adProtectionEnabled: false, newAccountAlertsEnabled: true
  }
};

test("un snapshot complet iese din decodare identic", () => {
  assert.deepEqual(decodeRaidSnapshot(COMPLETE, new Date(0)), COMPLETE);
});

test("intrarile fara identificator nu ajung la restaurare, iar protectiile accepta doar boolean", () => {
  const decoded = decodeRaidSnapshot({
    channels: [{ name: "fara id" }, "text", null],
    roles: [{ roleId: 7 }],
    webhooks: [{ webhookId: "w1" }],
    invites: [{}],
    protections: { antiRaidEnabled: "false", threatProtectionEnabled: true }
  }, CAPTURED);
  assert.deepEqual([decoded.channels, decoded.roles, decoded.webhooks, decoded.invites], [[], [], [], []]);
  assert.equal(decoded.protections.antiRaidEnabled, false);
  assert.equal(decoded.protections.threatProtectionEnabled, true);
  assert.equal(decoded.capturedAt, CAPTURED);
});

test("operatiunile de tip necunoscut sunt ignorate, iar starea necunoscuta se reia ca pending", () => {
  const decoded = decodeRecoveryOperations([
    { kind: "delete-everything", resourceId: "c1" },
    { kind: "recreate-channel", resourceId: "c1", label: "general", status: "alta", attempts: 2, detail: null }
  ]);
  assert.deepEqual(decoded, [{ kind: "recreate-channel", resourceId: "c1", label: "general", status: "pending", attempts: 2, detail: null }]);
});

test("un remap incomplet nu e aplicat", () => {
  assert.deepEqual(decodeRemaps([{ previousId: "a" }, { previousId: "a", nextId: "b" }]), [{ previousId: "a", nextId: "b" }]);
});
