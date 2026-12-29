import test from "node:test";
import assert from "node:assert/strict";

import { decodeAdAttempt, decodeAdRequest } from "../../features/ad-protection/adRecordDecoders.js";
import { decodePermissionRequest } from "../../features/moderation-guard/permissionRequestDecoder.js";
import { decodeProtectedResource } from "../../features/protected-resources/protectedResourceDecoder.js";
import { decodeRaidIncident } from "../../features/anti-raid/raidIncidentDecoder.js";

const AT = new Date("2026-01-01T00:00:00.000Z");
const REQUEST = {
  _id: "r1", guildId: "g1", type: "webhook", requesterId: "u1", reason: "", status: "approved",
  target: "c1", action: "create", requestedAt: AT, expiresAt: AT, approvedPermissions: ["8"]
};

test("o aprobare cu expirare sau limita ilizibila nu devine aprobare fara limita", () => {
  assert.equal(decodePermissionRequest(REQUEST)?.expiresAt, AT);
  assert.equal(decodePermissionRequest({ ...REQUEST, expiresAt: "ieri" }), null);
  assert.equal(decodePermissionRequest({ ...REQUEST, approvedAmount: "5" }), null);
  assert.equal(decodePermissionRequest({ ...REQUEST, approvedTarget: 7 }), null);
  assert.equal(decodePermissionRequest({ ...REQUEST, status: "acceptat" }), null);
});

test("campurile optionale absente raman absente, nu devin liste goale", () => {
  const { approvedPermissions: _removed, ...withoutPermissions } = REQUEST;
  assert.equal(decodePermissionRequest(withoutPermissions)?.approvedPermissions, undefined);
  assert.deepEqual(decodePermissionRequest(REQUEST)?.approvedPermissions, ["8"]);
});

test("o cerere de reclama cu status necunoscut sau expirare ilizibila e respinsa", () => {
  const ad = { _id: "a1", guildId: "g1", requesterId: "u1", adText: "text", fingerprint: "f", status: "approved", requestedAt: AT };
  assert.equal(decodeAdRequest(ad)?.expiresAt, null);
  assert.equal(decodeAdRequest({ ...ad, expiresAt: "x" }), null);
  assert.equal(decodeAdRequest({ ...ad, status: "da" }), null);
});

test("istoricul de reclame pastreaza doar intrarile cu data reala", () => {
  const attempt = decodeAdAttempt({ _id: "g:u", guildId: "g", userId: "u", strikes: "3", history: [{ at: AT, summary: "s", warned: true }, { at: "x" }] });
  assert.equal(attempt?.strikes, 0);
  assert.deepEqual(attempt?.history, [{ at: AT, channelId: null, summary: "s", warned: true }]);
});

test("incidentul de raid arunca participantii fara id si pasii necunoscuti", () => {
  const incident = decodeRaidIncident({
    _id: "i1", guildId: "g1", stage: "confirmed", startedAt: AT,
    participants: [{ userId: "u1", state: "stopped", appliedSteps: ["ban", "explode"] }, { bot: true }],
    lockedChannels: [{ channelId: "c1", previousSendMessages: "true" }]
  });
  assert.deepEqual(incident?.participants.map(entry => [entry.userId, entry.state, entry.appliedSteps]), [["u1", "stopped", ["ban"]]]);
  assert.equal(incident?.lockedChannels[0]?.previousSendMessages, null);
  assert.equal(decodeRaidIncident({ _id: "i1", guildId: "g1", stage: "altceva", startedAt: AT }), null);
});

test("resursa protejata are snapshot complet si tip cunoscut", () => {
  const stored = { _id: "g1:c1", guildId: "g1", resourceId: "c1", type: "channel", addedAt: AT, snapshot: { name: "general", position: "2" } };
  const decoded = decodeProtectedResource(stored);
  assert.deepEqual([decoded?.snapshot.name, decoded?.snapshot.position, decoded?.snapshot.overwrites], ["general", null, []]);
  assert.equal(decodeProtectedResource({ ...stored, type: "server" }), null);
});
