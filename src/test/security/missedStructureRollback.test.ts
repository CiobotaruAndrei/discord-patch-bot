import test from "node:test";
import assert from "node:assert/strict";
import { AuditLogEvent } from "discord.js";

import { createObservedStructureChanges } from "../../app/runtime/observedStructureChanges.js";
import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import { createMissedStructureReview } from "../../app/runtime/protections/missedStructureReview.js";
import type { ProtectionContext } from "../../app/runtime/protections/protectionContext.js";
import { createServerStructureGuardRuntime } from "../../features/server-structure/serverStructureGuardRuntime.js";
import { moduleContext } from "../moduleContextStub.js";
import { handledChangesInMemory } from "./handledChangesInMemory.js";
import { itemAt } from "../itemAt.js";

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 30, 12);

function serverWithUnapprovedChannel() {
  const discord = { refuses: true, deletions: 0 };
  const channels = new Map<string, unknown>();
  channels.set("c1", {
    id: "c1",
    delete: async () => {
      discord.deletions += 1;
      if (discord.refuses) throw new Error("Discord indisponibil");
      channels.delete("c1");
    }
  });
  const guild = {
    id: "g1", ownerId: "owner", roles: { cache: new Map<string, unknown>() }, channels: { cache: channels },
    members: { me: { id: "bot" }, cache: new Map([["mod-1", { id: "mod-1" }]]), fetch: async () => ({ id: "mod-1", roles: { cache: new Map<string, unknown>() } }) },
    fetchAuditLogs: async ({ type }: { type: number }) => ({
      entries: type === AuditLogEvent.ChannelCreate
        ? [{ id: "e1", action: type, executor: { id: "mod-1" }, target: { id: "c1" }, createdTimestamp: START - MINUTE, changes: [{ key: "name", new: "spam" }] }]
        : []
    })
  };
  const alerts: string[] = [];
  const handled = handledChangesInMemory();
  const guard = createServerStructureGuardRuntime({
    isProtectedResource: async () => false,
    reportRaidActor: async () => undefined,
    rememberRecreated: async () => undefined,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    retryRefillLater: () => undefined,
    gate: { readSituation: async () => ({ guardEnabled: true, raidConfirmed: false }), consumeApproval: async () => null },
    signalAntiRaid: async () => undefined,
    recordAudit: async () => undefined,
    publish: async (_guildId, message) => { alerts.push(message); }
  });
  const review = createMissedStructureReview(moduleContext<ProtectionContext>({
    guildOf: () => guild,
    handledChanges: handled,
    observedStructureChanges: createObservedStructureChanges(),
    ownStructureChanges: createOwnStructureChanges(),
    protectedResources: { list: async () => [] },
    mongo: { RaidSnapshotModel: {} }
  }), guard);
  return { discord, channels, alerts, handled, review: () => review("g1", START - 10 * MINUTE, START) };
}

test("un canal neaprobat pe care Discord nu a lasat botul sa il stearga este incercat din nou", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const server = serverWithUnapprovedChannel();

  assert.equal(await server.review(), false, "perioada nu se inchide cat timp canalul a ramas");
  assert.equal(await server.review(), false);
  assert.equal(server.alerts.length, 1, "aceeasi nereusita se anunta o singura data");
  assert.equal(server.handled.settledIds.size, 0);

  server.discord.refuses = false;
  assert.equal(await server.review(), true);
  assert.equal(server.channels.has("c1"), false);
  assert.equal(server.alerts.length, 2);
  assert.match(itemAt(server.alerts, 1), /incercata din nou/);
  assert.deepEqual([...server.handled.settledIds], ["e1"]);
});

test("dupa o ora de incercari canalul ramane in seama ownerului", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const server = serverWithUnapprovedChannel();
  assert.equal(await server.review(), false);
  t.mock.timers.tick(61 * MINUTE);
  assert.equal(await server.review(), true);
  const { deletions } = server.discord;
  assert.equal(await server.review(), true);
  assert.equal(server.discord.deletions, deletions, "botul nu mai sterge un canal pe care ownerul poate l-a pastrat");
  assert.equal(server.alerts.length, 1);
});
