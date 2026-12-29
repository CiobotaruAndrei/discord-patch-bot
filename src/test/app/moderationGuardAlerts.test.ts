"use strict";

import test from "node:test";
import assert from "node:assert/strict";

import { createModerationGuardAlerts } from "../../app/runtime/moderationGuardAlerts.js";

function harness(settings: { moderationGuardEnabled?: boolean; permissionRequestChannelId?: string | null } | null, publishFails = false) {
  const published: string[] = [];
  const adminAlerts: string[] = [];
  const alert = createModerationGuardAlerts({
    readSettings: async () => settings,
    publish: async (_guildId, message) => {
      published.push(message);
      if (publishFails) throw new Error("canal sters");
    },
    adminAlert: async kind => { adminAlerts.push(kind); }
  });
  return { alert, published, adminAlerts };
}

test("alertele moderation-guard ajung in canalul ales cu /set permission-request-channel", async () => {
  const { alert, published, adminAlerts } = harness({ moderationGuardEnabled: true, permissionRequestChannelId: "c1" });
  await alert("security:permission-delegation", "Titlu", () => "Rol Moderator", "g1", "u1");
  assert.deepEqual(published, ["**Titlu**\nRol Moderator"]);
  assert.deepEqual(adminAlerts, []);
});

test("fara canal, cu protectia oprita sau fara server, alerta merge la administratori", async () => {
  for (const settings of [null, { moderationGuardEnabled: true, permissionRequestChannelId: null }, { moderationGuardEnabled: false, permissionRequestChannelId: "c1" }]) {
    const { alert, published, adminAlerts } = harness(settings);
    await alert("security:permission-delegation", "Titlu", "Corp", "g1");
    assert.deepEqual([published.length, adminAlerts.length], [0, 1]);
  }
  const { alert, adminAlerts } = harness({ moderationGuardEnabled: true, permissionRequestChannelId: "c1" });
  await alert("security:permission-delegation", "Titlu", "Corp");
  assert.equal(adminAlerts.length, 1);
});

test("un canal nefolosibil nu opreste protectia: publicarea anunta deja administratorii", async () => {
  const { alert, published } = harness({ moderationGuardEnabled: true, permissionRequestChannelId: "c1" }, true);
  await assert.doesNotReject(async () => alert("security:permission-delegation", "Titlu", "Corp", "g1"));
  assert.equal(published.length, 1);
});
