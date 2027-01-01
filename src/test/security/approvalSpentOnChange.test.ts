import { silentFailures } from "../silentFailures.js";
import test from "node:test";
import assert from "node:assert/strict";

import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import { batchTarget } from "../../features/moderation-guard/permissionRequestTypes.js";
import { permissionRequestStore } from "./permissionRequestStore.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

const NOW = new Date("2026-12-30T12:00:00.000Z");
const HOUR = 60 * 60_000;
const at = (offset: number) => new Date(NOW.getTime() + offset);

function approved(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    _id: "p1", guildId: "g1", type: "server-structure", requesterId: "mod-1", reason: "motiv", status: "approved", target: "c1", action: "channel-delete",
    requestedAt: at(-HOUR), respondedAt: at(-HOUR), expiresAt: at(HOUR), ...overrides
  };
}

const attempt = { target: "c1", action: "channel-delete" };
const change = (entryId: string, madeAt = NOW) => ({ change: { entryId, madeAt: madeAt.getTime() } });

test("aceeasi schimbare nu consuma doua aprobari si nu ramane fara aprobarea ei", async () => {
  const store = permissionRequestStore([approved(), approved({ _id: "p2" })]);
  const requests = createPermissionRequestRepository(store, silentFailures);
  const [first, again] = [await requests.consume("g1", "server-structure", "mod-1", attempt, NOW, change("e1")), await requests.consume("g1", "server-structure", "mod-1", attempt, at(5_000), change("e1"))];
  assert.deepEqual([first?._id, again?._id], ["p1", "p1"]);
  assert.equal(itemAt(store.records, 1).status, "approved");
  assert.equal((await requests.consume("g1", "server-structure", "mod-1", attempt, at(6_000), change("e2")))?._id, "p2");
});

test("o aprobare valabila cand a fost facuta schimbarea este buna si dupa ce a expirat", async () => {
  const store = permissionRequestStore([approved({ expiresAt: at(-10 * 60_000) })]);
  const requests = createPermissionRequestRepository(store, silentFailures);
  assert.equal(await requests.consume("g1", "server-structure", "mod-1", attempt, NOW), null);
  assert.equal(await requests.consume("g1", "server-structure", "mod-1", attempt, NOW, change("tarziu", at(-60_000))), null);
  assert.equal((await requests.consume("g1", "server-structure", "mod-1", attempt, NOW, change("la timp", at(-HOUR / 2))))?._id, "p1");
});

test("o aprobare data dupa schimbare nu o acopera si ramane pentru urmatoarea", async () => {
  const store = permissionRequestStore([approved({ respondedAt: at(-10 * 60_000) })]);
  const requests = createPermissionRequestRepository(store, silentFailures);
  assert.equal(await requests.consume("g1", "server-structure", "mod-1", attempt, NOW, change("inainte de aprobare", at(-HOUR / 2))), null);
  assert.equal(itemAt(store.records, 0).status, "approved");
  assert.equal((await requests.consume("g1", "server-structure", "mod-1", attempt, NOW, change("dupa aprobare", at(-5 * 60_000))))?._id, "p1");
});

test("ceasul botului putin inaintea celui de la Discord nu strica o aprobare folosita imediat", async () => {
  const requests = createPermissionRequestRepository(permissionRequestStore([approved({ respondedAt: at(0) })]), silentFailures);
  assert.equal((await requests.consume("g1", "server-structure", "mod-1", attempt, at(3_000), change("e1", at(-2_000))))?._id, "p1");
});

test("o cerere expirata inainte de raspunsul ownerului nu devine aprobare", async () => {
  const requests = createPermissionRequestRepository(permissionRequestStore([approved({ status: "expired", respondedAt: null })]), silentFailures);
  assert.equal(await requests.consume("g1", "server-structure", "mod-1", attempt, NOW, change("e1", at(-60_000))), null);
});

test("o aprobare consumata fara raspuns de la baza de date nu se pierde", async () => {
  for (const record of [approved(), approved({ target: batchTarget("channel"), resourceKind: "channel", amount: 3, remainingAmount: 3 })]) {
    const store = permissionRequestStore([record]);
    const save = store.updateOne.bind(store);
    store.updateOne = async (...args) => {
      await save(...args);
      return save(...args);
    };
    const requests = createPermissionRequestRepository(store, silentFailures);
    const used = await requests.consume("g1", "server-structure", "mod-1", { ...attempt, target: requiredText(record.target), resourceKind: "channel" }, NOW, change("e1"));
    assert.equal(used?._id, "p1");
    if ("remainingAmount" in record) assert.equal(record.remainingAmount, 2, "reincercarea nu scade a doua oara");
  }
});

test("un grup de aprobari deja folosite pentru aceeasi schimbare ramane valabil", async () => {
  const store = permissionRequestStore([approved(), approved({ _id: "p2", action: "channel-create" })]);
  const requests = createPermissionRequestRepository(store, silentFailures);
  const attempts = [attempt, { target: "c1", action: "channel-create" }];
  const spent = { entryId: "e1", madeAt: NOW.getTime() };
  assert.equal((await requests.consumeAll("g1", "server-structure", "mod-1", attempts, NOW, spent))?.length, 2);
  assert.equal((await requests.consumeAll("g1", "server-structure", "mod-1", attempts, at(5_000), spent))?.length, 2);
  assert.equal((await requests.spentOn("g1", "e1"))?._id, "p1");
  assert.equal(await requests.spentOn("g1", "e2"), null);
});
