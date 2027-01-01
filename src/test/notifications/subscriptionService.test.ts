import { createPlayerCountWatchCollection } from "../playerCountWatchTestKit.js";
import test from "node:test";
import { valueAt } from "../recordedValuePath.js";
import { recordOf } from "../../shared/unknownValues.js";
import assert from "node:assert/strict";
import { createPlayerCountWatchRepository } from "../../features/player-count/playerCountWatchRepository.js";
import { activeSubscriptionChannel, createSubscriptionService } from "../../features/subscriptions/subscriptionService.js";
import { itemAt } from "../itemAt.js";

type RecordedWrite = { filter: Record<string, unknown>; update: Record<string, unknown>; options?: Record<string, unknown> | undefined };

function makeHarness(input?: { finalizeMatchedCount?: number; rejectWrites?: boolean }) {
  const writes: RecordedWrite[] = [];
  const logs: Array<{ level: string; context: string; message: string }> = [];
  const watch = createPlayerCountWatchCollection([{ guildId: "g1", gameKey: "cs2", appId: "730", playerCount: 5, fetchedAt: new Date(0) }]);
  const service = createSubscriptionService({
    PlayerCountWatchModel: watch,
    GuildModel: {
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) => {
        assert.ok(!Array.isArray(update));
        writes.push({ filter, update, options });
        if (input?.rejectWrites) throw new Error("mongo down");
        return { matchedCount: input?.finalizeMatchedCount ?? 1 };
      }
    },
    logger: (level, context, message) => { logs.push({ level, context, message }); },
    OP_UPDATE_OPTS: { writeConcern: { w: 1 } },
    makeActivationId: () => "act-1"
  });
  return { service, writes, logs, watch };
}

function setOf(write: RecordedWrite): Record<string, unknown> {
  return recordOf(write.update.$set);
}

test("startUpdates: activare + baseline + finalize cu gardul de activation-id, in aceasta ordine", async () => {
  const { service, writes } = makeHarness();
  const seedOrder: string[] = [];
  const outcome = await service.startUpdates("g1", "c1", async () => {
    seedOrder.push(`seed-dupa-${writes.length}-scrieri`);
  });
  assert.deepEqual(outcome, { status: "activated" });
  assert.deepEqual(seedOrder, ["seed-dupa-1-scrieri"], "baseline-ul ruleaza dupa scrierea de activare");
  assert.equal(writes.length, 2);
  assert.deepEqual(itemAt(writes, 0).filter, { _id: "g1" });
  assert.equal(setOf(itemAt(writes, 0)).subscribed, true);
  assert.equal(setOf(itemAt(writes, 0)).notificationChannelId, "c1");
  assert.equal(setOf(itemAt(writes, 0)).updatesActivationId, "act-1");
  assert.deepEqual(setOf(itemAt(writes, 0)).pendingUpdates, {});
  assert.equal(itemAt(writes, 0).options?.upsert, true);
  assert.equal(itemAt(writes, 1).filter.updatesActivationId, "act-1", "finalize-ul e conditionat de activation-id");
  assert.equal(itemAt(writes, 1).filter.subscribed, true);
  assert.equal(setOf(itemAt(writes, 1)).updatesInitializing, false);
  assert.ok(typeof setOf(itemAt(writes, 1)).seenHashVersionUpdates === "number");
});

test("startUpdates: finalize cu matchedCount 0 => superseded, fara rollback", async () => {
  const { service, writes, logs } = makeHarness({ finalizeMatchedCount: 0 });
  const outcome = await service.startUpdates("g1", "c1", async () => {});
  assert.deepEqual(outcome, { status: "superseded" });
  assert.equal(writes.length, 2, "doar activare + finalize, fara scriere de rollback");
  assert.equal(logs.length, 0);
});

test("startUpdates: baseline esuat => rollback conditionat de activation-id + WARN + invalidare", async () => {
  const { service, writes, logs } = makeHarness();
  const boom = new Error("baseline boom");
  const outcome = await service.startUpdates("g1", "c1", async () => { throw boom; });
  assert.deepEqual(outcome, { status: "baseline-failed", error: boom });
  assert.equal(writes.length, 2);
  assert.deepEqual(itemAt(writes, 1).filter, { _id: "g1", updatesActivationId: "act-1" });
  assert.equal(setOf(itemAt(writes, 1)).subscribed, false);
  assert.equal(setOf(itemAt(writes, 1)).notificationChannelId, null);
  const lastError = setOf(itemAt(writes, 1)).updatesLastError;
  assert.equal(valueAt(lastError, "message"), "baseline boom");
  assert.equal(valueAt(lastError, "channelId"), "c1");
  assert.deepEqual(logs, [{ level: "WARN", context: "START_UPDATES", message: "Activat, dar baseline-ul initial a esuat" }]);
});

test("startDiscounts: foloseste campurile de reduceri si pendingDiscounts ca lista goala", async () => {
  const { service, writes } = makeHarness();
  const outcome = await service.startDiscounts("g2", "c2", async () => {});
  assert.deepEqual(outcome, { status: "activated" });
  assert.equal(setOf(itemAt(writes, 0)).discountsSubscribed, true);
  assert.equal(setOf(itemAt(writes, 0)).discountChannelId, "c2");
  assert.deepEqual(setOf(itemAt(writes, 0)).pendingDiscounts, []);
  assert.equal(itemAt(writes, 1).filter.discountsActivationId, "act-1");
  assert.ok(typeof setOf(itemAt(writes, 1)).seenHashVersionDiscounts === "number");
});

test("stopUpdates/stopDiscounts: o singura scriere care goleste pending si scoate activation-id", async () => {
  const { service, writes } = makeHarness();
  await service.stopUpdates("g1");
  await service.stopDiscounts("g1");
  assert.equal(writes.length, 2);
  assert.equal(setOf(itemAt(writes, 0)).subscribed, false);
  assert.deepEqual(setOf(itemAt(writes, 0)).pendingUpdates, {});
  assert.deepEqual(itemAt(writes, 0).update.$unset, { updatesActivationId: "" });
  assert.equal(setOf(itemAt(writes, 1)).discountsSubscribed, false);
  assert.deepEqual(setOf(itemAt(writes, 1)).pendingDiscounts, []);
  assert.deepEqual(itemAt(writes, 1).update.$unset, { discountsActivationId: "" });
});

test("startDlc/stopDlc: activare atomica cu activation-id + baseline + finalize (fara pending/seen-hash), $unset la stop (audit, #12)", async () => {
  const { service, writes } = makeHarness();
  const seedOrder: string[] = [];
  const outcome = await service.startDlc("g1", "c1", async () => { seedOrder.push(`seed-dupa-${writes.length}`); });
  assert.deepEqual(outcome, { status: "activated" });
  assert.deepEqual(seedOrder, ["seed-dupa-1"], "baseline-ul DLC ruleaza dupa scrierea de activare");
  assert.equal(writes.length, 2);
  assert.equal(setOf(itemAt(writes, 0)).dlcSubscribed, true);
  assert.equal(setOf(itemAt(writes, 0)).dlcChannelId, "c1");
  assert.equal(setOf(itemAt(writes, 0)).dlcInitializing, true);
  assert.equal(setOf(itemAt(writes, 0)).dlcActivationId, "act-1");
  assert.equal(itemAt(writes, 0).options?.upsert, true);
  assert.equal("pendingDlc" in setOf(itemAt(writes, 0)), false, "DLC nu are camp de pending");
  assert.equal(itemAt(writes, 1).filter.dlcActivationId, "act-1", "finalize conditionat de activation-id");
  assert.equal(setOf(itemAt(writes, 1)).dlcInitializing, false);
  assert.equal("seenHashVersionDlc" in setOf(itemAt(writes, 1)), false, "DLC nu are seen-hash-version");

  await service.stopDlc("g1");
  assert.equal(setOf(itemAt(writes, 2)).dlcSubscribed, false);
  assert.equal(setOf(itemAt(writes, 2)).dlcChannelId, null);
  assert.deepEqual(itemAt(writes, 2).update.$unset, { dlcActivationId: "" });
});

test("startDlc: baseline esuat => rollback conditionat de activation-id + dlcLastError + WARN (audit, #12)", async () => {
  const { service, writes, logs } = makeHarness();
  const boom = new Error("dlc baseline boom");
  const outcome = await service.startDlc("g1", "c1", async () => { throw boom; });
  assert.deepEqual(outcome, { status: "baseline-failed", error: boom });
  assert.equal(writes.length, 2);
  assert.deepEqual(itemAt(writes, 1).filter, { _id: "g1", dlcActivationId: "act-1" });
  assert.equal(setOf(itemAt(writes, 1)).dlcSubscribed, false);
  assert.equal(setOf(itemAt(writes, 1)).dlcChannelId, null);
  const lastError = setOf(itemAt(writes, 1)).dlcLastError;
  assert.equal(valueAt(lastError, "message"), "dlc baseline boom");
  assert.equal(valueAt(lastError, "channelId"), "c1");
  assert.deepEqual(logs, [{ level: "WARN", context: "START_DLC", message: "Activat, dar baseline-ul DLC a esuat" }]);
});

test("player-count: activarea este protejata de token, iar stop curata toata starea", async () => {
  const { service, writes, watch } = makeHarness();
  const baseline = [{ gameKey: "cs2", appId: "730", playerCount: 1000, fetchedAt: new Date() }];
  assert.deepEqual(await service.startPlayerCount("g1", "c1", async () => baseline), { status: "activated" });
  assert.equal(setOf(itemAt(writes, 0)).playerCountSubscribed, false);
  assert.equal(setOf(itemAt(writes, 0)).playerCountInitializing, true);
  assert.deepEqual(watch.records(), [{ guildId: "g1", ...baseline[0] }], "cifra ramasa de la o pornire veche este inlocuita, altfel urma o alerta falsa");
  assert.equal(setOf(itemAt(writes, 1)).playerCountSubscribed, true);
  await service.stopPlayerCount("g1");
  assert.deepEqual(watch.records(), [], "stop sterge cifrele, cum spune raspunsul comenzii");
  assert.deepEqual(setOf(itemAt(writes, 2)), {
    playerCountSubscribed: false,
    playerCountChannelId: null,
    playerCountInitializing: false,
    playerCountGames: []
  });
  assert.deepEqual(itemAt(writes, 2).update.$unset, { playerCountActivationId: "" });
});

test("rollbackActivation: esecul scrierii de rollback nu arunca, dar tot logheaza si invalideaza", async () => {
  const { service, logs } = makeHarness({ rejectWrites: true });
  await service.rollbackActivation("discounts", "g3", "c3", "act-x", new Error("seed a picat"));
  assert.deepEqual(logs.map(log => log.level), ["ERROR", "WARN"]);
  assert.match(itemAt(logs, 0).message, /nu a putut fi refacuta pentru guild g3/);
  assert.equal(itemAt(logs, 1).message, "Activat, dar baseline-ul de reduceri a esuat");
});

test("player-count: o activare inlocuita intre timp nu scrie linia de start", async () => {
  const { service, watch } = makeHarness({ finalizeMatchedCount: 0 });
  const baseline = [{ gameKey: "cs2", appId: "730", playerCount: 1000, fetchedAt: new Date() }];
  assert.deepEqual(await service.startPlayerCount("g1", "c1", async () => baseline), { status: "superseded" });
  assert.deepEqual(watch.records(), []);
});

test("player-count: doua porniri suprapuse raman cu masuratoarea noua, in orice ordine ajung scrierile (review PR #1104)", async () => {
  const older = { gameKey: "cs2", appId: "730", playerCount: 1000, fetchedAt: new Date("2026-12-23T10:00:00Z") };
  const newer = { ...older, playerCount: 4000, fetchedAt: new Date("2026-12-23T10:00:05Z") };

  for (const order of [[older, newer], [newer, older]]) {
    const { watch, logs } = makeHarness();
    const repository = createPlayerCountWatchRepository(watch);
    await watch.deleteMany({ guildId: "g1" });
    for (const entry of order) await repository.seedMeasurement({ guildId: "g1", ...entry });
    assert.deepEqual(watch.records(), [{ guildId: "g1", ...newer }], "cifra veche ar porni o alerta falsa la prima verificare");
    assert.deepEqual(logs, []);
  }
});

test("repornirea cu baseline esuat lasa abonamentul de dinainte activ pe canalul lui", async () => {
  const boom = new Error("steam indisponibil");
  const fail = async () => { throw boom; };
  for (const [method, subscribed, channel] of [
    ["startUpdates", "subscribed", "notificationChannelId"],
    ["startDiscounts", "discountsSubscribed", "discountChannelId"],
    ["startDlc", "dlcSubscribed", "dlcChannelId"],
    ["startPlayerCount", "playerCountSubscribed", "playerCountChannelId"]
  ] as const) {
    const { service, writes } = makeHarness();
    assert.deepEqual(await service[method]("g1", "canal-nou", fail, "canal-vechi"), { status: "baseline-failed", error: boom, keptChannelId: "canal-vechi" }, method);
    const rollback = setOf(itemAt(writes, writes.length - 1));
    assert.equal(rollback[subscribed], true, method);
    assert.equal(rollback[channel], "canal-vechi", method);
    const lastError = Object.entries(rollback).find(([field]) => field.endsWith("LastError"))?.[1];
    assert.equal(recordOf(lastError).message, "steam indisponibil", `${method}: /maintenance arata motivul`);
  }
});

test("repornirea nu pretinde ca abonamentul vechi a ramas activ cand revenirea nu s-a scris", async () => {
  const boom = new Error("steam indisponibil");
  const { service } = makeHarness({ finalizeMatchedCount: 0 });
  assert.deepEqual(await service.startUpdates("g1", "canal-nou", async () => { throw boom; }, "canal-vechi"), { status: "baseline-failed", error: boom });
});

test("doar un abonament pornit complet conteaza ca abonament de dinainte", () => {
  assert.equal(activeSubscriptionChannel({ subscribed: true, channelId: "c1", initializing: false }), "c1");
  assert.equal(activeSubscriptionChannel({ subscribed: true, channelId: "c1", initializing: true }), null);
  assert.equal(activeSubscriptionChannel({ subscribed: false, channelId: "c1" }), null);
  assert.equal(activeSubscriptionChannel({ subscribed: true, channelId: null }), null);
});
