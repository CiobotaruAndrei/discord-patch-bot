"use strict";

import { silentFailures } from "../silentFailures.js";
import test from "node:test";
import assert from "node:assert/strict";

import { createRepeatedAlertNotices } from "../../features/threat-inspection/repeatedNotices.js";
import { createModerationGuardAlerts } from "../../app/runtime/moderationGuardAlerts.js";

function harness(settings: { moderationGuardEnabled?: boolean; permissionRequestChannelId?: string | null } | null, publishFails = false) {
  const published: string[] = [];
  const adminAlerts: string[] = [];
  let now = 1_000_000;
  const alert = createModerationGuardAlerts({ failures: silentFailures,
    notices: createRepeatedAlertNotices(() => now, 60_000),
    readSettings: async () => settings,
    publish: async (_guildId, message) => {
      published.push(message);
      if (publishFails) throw new Error("canal sters");
    },
    adminAlert: async kind => { adminAlerts.push(kind); }
  });
  return { alert, published, adminAlerts, advance: (ms: number) => { now += ms; } };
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

test("aceeasi alerta despre aceeasi resursa nu umple canalul de aprobari; dupa pauza se trimite din nou", async () => {
  const { alert, published, advance } = harness({ moderationGuardEnabled: true, permissionRequestChannelId: "c1" });
  for (let attempt = 0; attempt < 5; attempt++) await alert("security:permission-delegation", "Titlu", "Corp", "g1", "rol-1");
  assert.equal(published.length, 1);
  await alert("security:permission-delegation", "Titlu", "Corp", "g1", "rol-2");
  await alert("security:permission-delegation", "Titlu", "Corp", "g2", "rol-1");
  assert.equal(published.length, 3, "alta resursa sau alt server se anunta separat");
  advance(60_000);
  await alert("security:permission-delegation", "Titlu", "Corp", "g1", "rol-1");
  assert.equal(published.length, 4);
});

test("o alerta care nu a ajuns in canal nu porneste pauza", async () => {
  const { alert, published } = harness({ moderationGuardEnabled: true, permissionRequestChannelId: "c1" }, true);
  await alert("security:permission-delegation", "Titlu", "Corp", "g1", "rol-1");
  await alert("security:permission-delegation", "Titlu", "Corp", "g1", "rol-1");
  assert.equal(published.length, 2);
});

test("un canal nefolosibil nu opreste protectia: publicarea anunta deja administratorii", async () => {
  const { alert, published } = harness({ moderationGuardEnabled: true, permissionRequestChannelId: "c1" }, true);
  await assert.doesNotReject(async () => alert("security:permission-delegation", "Titlu", "Corp", "g1"));
  assert.equal(published.length, 1);
});
