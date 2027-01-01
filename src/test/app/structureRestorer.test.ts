import { silentFailures } from "../silentFailures.js";
import test from "node:test";
import assert from "node:assert/strict";
import { ChannelType } from "discord.js";

import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import { createStructureRestorer, recreateWebhook } from "../../app/runtime/structureRestorer.js";
import { captureSnapshot } from "../../features/resource-state/resourceState.js";
import { itemAt } from "../itemAt.js";

const REASON = "motivul din Audit Log";

function rolesServer(moveFails = false) {
  const created: Array<Record<string, unknown>> = [];
  const moves: number[] = [];
  const cache = new Map([["everyone", 0], ["r1", 1], ["r2", 2], ["r3", 3]].map(([id, rawPosition]) => [id, { id, rawPosition }]));
  const guild = {
    roles: {
      cache,
      create: async (payload: Record<string, unknown>) => {
        created.push(payload);
        return {
          id: "nou", rawPosition: 1,
          setPosition: async (position: number) => {
            if (moveFails) throw new Error("Missing Permissions");
            moves.push(position);
          }
        };
      }
    }
  };
  const ownChanges = createOwnStructureChanges();
  return { created, moves, ownChanges, restorer: createStructureRestorer(guild, ownChanges, () => REASON, silentFailures) };
}

const STAFF = captureSnapshot({ name: "Staff", rawPosition: 3, color: 255, hoist: true, mentionable: false, permissions: 8n });

test("un rol recreat ajunge deasupra acelorasi roluri, cu motiv si cu campul actual pentru culoare", async () => {
  const { restorer, created, moves } = rolesServer();
  assert.deepEqual(await restorer.recreateRole(STAFF), { roleId: "nou", positioned: true });
  assert.deepEqual(created, [{ name: "Staff", permissions: 8n, colors: { primaryColor: 255 }, hoist: true, mentionable: false, reason: REASON }]);
  assert.deepEqual(moves, [3]);
});

test("un rol creat care nu poate fi mutat nu este pierdut din evidenta", async () => {
  const { restorer, ownChanges } = rolesServer(true);
  assert.deepEqual(await restorer.recreateRole(STAFF), { roleId: "nou", positioned: false });
  assert.equal(ownChanges.includes("roleCreate", "nou"), true, "altfel botul si-ar trata propriul rol ca pe unul creat fara aprobare");
});

function channelsServer(live: Record<string, unknown> = {}) {
  const payloads: Array<Record<string, unknown>> = [];
  const remember = async (payload: Record<string, unknown>) => { payloads.push(payload); return { id: "nou" }; };
  const cache = new Map<string, Record<string, unknown>>([
    ["cat", { id: "cat", type: ChannelType.GuildCategory, rawPosition: 0 }],
    ["c1", { id: "c1", type: ChannelType.GuildText, rawPosition: 4, edit: remember, ...live }]
  ]);
  return { payloads, restorer: createStructureRestorer({ channels: { cache, create: remember } }, createOwnStructureChanges(), () => REASON, silentFailures) };
}

const saved = (over: Record<string, unknown> = {}) => captureSnapshot({ name: "reguli", type: ChannelType.GuildText, rawPosition: 4, parentId: "cat", ...over });

test("un canal a carui categorie nu mai exista este refacut fara categorie, nu abandonat", async () => {
  const { restorer, payloads } = channelsServer();
  await restorer.recreateChannel(saved());
  await restorer.recreateChannel(saved({ parentId: "cat-stearsa" }));
  await restorer.restoreChannel("c1", saved({ parentId: "cat-stearsa" }));
  assert.deepEqual(payloads.map(payload => payload.parent), ["cat", null, null]);
  assert.ok(payloads.every(payload => payload.reason === REASON));
});

test("tipul canalului se trimite numai cand a fost schimbat", async () => {
  const same = channelsServer();
  await same.restorer.restoreChannel("c1", saved());
  assert.equal("type" in itemAt(same.payloads, 0), false);

  const converted = channelsServer({ type: ChannelType.GuildAnnouncement });
  await converted.restorer.restoreChannel("c1", saved());
  assert.equal(itemAt(converted.payloads, 0).type, ChannelType.GuildText);
});

test("o stergere esuata nu ramane notata ca schimbare a botului", async () => {
  const ownChanges = createOwnStructureChanges();
  const cache = new Map([["c1", { id: "c1", delete: async () => { throw new Error("Missing Permissions"); } }]]);
  const restorer = createStructureRestorer({ channels: { cache } }, ownChanges, () => REASON, silentFailures);
  await assert.rejects(restorer.remove("channel", "c1"), /Missing Permissions/);
  assert.equal(ownChanges.includes("channelDelete", "c1"), false);
});

test("un webhook fara avatar este recreat dintr-o singura incercare, iar eroarea lui ajunge mai departe", async () => {
  let attempts = 0;
  const channel = { createWebhook: async () => { attempts += 1; throw new Error("Missing Permissions"); } };
  await assert.rejects(recreateWebhook(channel, { webhookId: "w1", name: "Anunturi", avatar: null }, REASON), /Missing Permissions/);
  assert.equal(attempts, 1);
});

test("o categorie refacuta isi primeste inapoi, pe rand, doar canalele ramase fara ea la stergere", async () => {
  const ownChanges = createOwnStructureChanges();
  const moves: unknown[] = [];
  const channel = (id: string, parentId: string | null, refuses = false) => [id, {
    id, parentId,
    setParent: async (...request: unknown[]) => {
      if (refuses) throw new Error("Missing Permissions");
      moves.push([id, ...request]);
    }
  }] as const;
  const cache = new Map([channel("inca-legat", "veche"), channel("ramas", null), channel("scos-demult", null), channel("mutat", "alta"), channel("refuzat", null, true)]);
  const restorer = createStructureRestorer({ channels: { cache } }, ownChanges, () => REASON, silentFailures);
  const deletedAt = Date.now();
  ownChanges.rememberLeftCategory("scos-demult", "veche", deletedAt - 60_000);
  for (const id of ["ramas", "mutat", "refuzat"]) ownChanges.rememberLeftCategory(id, "veche", deletedAt);

  assert.deepEqual(await restorer.refillCategory("veche", deletedAt, "noua"), ["refuzat"]);
  const options = { lockPermissions: false, reason: REASON };
  assert.deepEqual(moves, [["inca-legat", "noua", options], ["ramas", "noua", options]]);
});
