import { noPersonalAlerts } from "../personalAlertRecipientStub.js";
import { textOf } from "../../shared/unknownValues.js";
import { makeStore } from "../deliverableOutboxStore.js";
import { valueAt } from "../recordedValuePath.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  createOutboxRuntime,
  applyDedupeMarker,
  messageHasDedupeMarker,
  outboxDedupeMarker
} from "../../features/notification-outbox/notificationOutbox.js";
import { createOutboxDelivery } from "../../features/notification-outbox/outboxDelivery.js";
import type { OutboxDeliveryClient } from "../../features/notification-outbox/outboxDelivery.js";
import { itemAt } from "../itemAt.js";

function makeChannel() {
  const sentPayloads: unknown[] = [];
  const channel = {
    id: "c1",
    send: async (payload: unknown) => { sentPayloads.push(payload); return { id: `m${sentPayloads.length}` }; },
    messages: { fetch: async (opts: { limit?: number }) => sentPayloads.slice(-(opts?.limit ?? 50)) }
  };
  const client: OutboxDeliveryClient = { isReady: () => true, user: { id: "bot-1" }, channels: { fetch: async () => channel } };
  return { client, sentPayloads };
}

function makeDelivery(recoveryVerify: boolean) {
  return createOutboxDelivery({
    recoveryStrict: false,
    canSendEmbeds: () => true,
    isPermanentDiscordError: () => false,
    acquireSendSlot: async () => undefined,
    applyDedupeMarker, messageHasDedupeMarker, outboxDedupeMarker,
    personalAlerts: noPersonalAlerts,
    recoveryVerify
  });
}

test("crash-sim cu recovery-verify: send reuseste, markSent esueaza/crash, worker repornit NU duplica", async () => {
  const store = makeStore();
  const runtime = createOutboxRuntime({
    NotificationOutboxModel: store.model,
    NotificationOutboxSentModel: store.sentModel,
    withMongoRetry: async <T>(fn: () => Promise<T>) => fn(),
    logger: () => undefined
  });
  const { client, sentPayloads } = makeChannel();
  const delivery = makeDelivery(true);

  await runtime.enqueueOutbox({ guildId: "g1", channelId: "c1", kind: "update", payload: { embeds: [{ title: "Patch 1.2" }] } });

  const origUpdate = store.model.updateOne;
  const origSentUpdate = store.sentModel.updateOne;
  store.model.updateOne = async (filter, update) => {
    const status = textOf(valueAt(update, "$set", "status"));
    if (status && ["delivered", "dead-lettered", "dropped"].includes(status)) throw new Error("crash inainte de finalizare");
    return origUpdate(filter, update);
  };
  store.sentModel.updateOne = async () => { throw new Error("crash inainte de markSent"); };
  const crashResult = await runtime.drainOutbox({
    isStillSubscribed: async () => true,
    deliver: (job) => delivery.deliver(client, job),
    recordDeadLetter: async () => undefined,
    maxAttempts: 5, backoffMs: 1000, limit: 1
  });
  store.model.updateOne = origUpdate;
  store.sentModel.updateOne = origSentUpdate;

  assert.equal(crashResult.markSentFailures, 1, "markSent a esuat in fereastra de crash");
  assert.equal(crashResult.deleteFailures, 1, "finalizarea a esuat (crash), dar drain-ul a contorizat fara sa arunce");
  assert.equal(sentPayloads.length, 1, "mesajul a fost trimis o data inainte de crash");
  assert.equal(await store.model.countDocuments(), 1, "jobul a ramas in coada (markSent si finalizarea nu s-au facut)");
  assert.equal(store.sent.size, 0, "markSent nu a apucat sa scrie in istoric (fereastra de risc)");

  delete itemAt(store.jobs, 0).lockedUntil;

  const result = await runtime.drainOutbox({
    isStillSubscribed: async () => true,
    deliver: (job) => delivery.deliver(client, job),
    recordDeadLetter: async () => undefined,
    maxAttempts: 5, backoffMs: 1000, limit: 5
  });

  assert.equal(sentPayloads.length, 1, "recovery-verify a gasit marker-ul in istoric -> NU re-trimite (zero duplicate)");
  assert.equal(result.recoveryDuplicates, 0, "starea deliveryAccepted elimina nevoia de a cauta marker-ul Discord");
  assert.equal(result.resumedFinalizations, 1, "workerul reia doar finalizarea persistata");
  assert.equal(await store.model.countDocuments(), 0, "jobul recuperat e finalizat fara re-trimitere");
});

test("crash-sim fara recovery-verify: starea deliveryAccepted previne duplicatul si reia finalizarea", async () => {
  const store = makeStore();
  const runtime = createOutboxRuntime({
    NotificationOutboxModel: store.model,
    NotificationOutboxSentModel: store.sentModel,
    withMongoRetry: async <T>(fn: () => Promise<T>) => fn(),
    logger: () => undefined
  });
  const { client, sentPayloads } = makeChannel();
  const delivery = makeDelivery(false);

  await runtime.enqueueOutbox({ guildId: "g1", channelId: "c1", kind: "update", payload: { embeds: [{ title: "Patch 1.2" }] } });

  const origUpdate = store.model.updateOne;
  const origSentUpdate = store.sentModel.updateOne;
  store.model.updateOne = async (filter, update) => {
    const status = textOf(valueAt(update, "$set", "status"));
    if (status && ["delivered", "dead-lettered", "dropped"].includes(status)) throw new Error("crash inainte de finalizare");
    return origUpdate(filter, update);
  };
  store.sentModel.updateOne = async () => { throw new Error("crash inainte de markSent"); };
  const crashResult = await runtime.drainOutbox({
    isStillSubscribed: async () => true,
    deliver: (job) => delivery.deliver(client, job),
    recordDeadLetter: async () => undefined,
    maxAttempts: 5, backoffMs: 1000, limit: 1
  });
  store.model.updateOne = origUpdate;
  store.sentModel.updateOne = origSentUpdate;
  assert.equal(crashResult.deleteFailures, 1, "finalizarea a esuat in crash, dar drain-ul a contorizat fara sa arunce");
  assert.equal(sentPayloads.length, 1);

  delete itemAt(store.jobs, 0).lockedUntil;

  const resumed = await runtime.drainOutbox({
    isStillSubscribed: async () => true,
    deliver: (job) => delivery.deliver(client, job),
    recordDeadLetter: async () => undefined,
    maxAttempts: 5, backoffMs: 1000, limit: 5
  });

  assert.equal(sentPayloads.length, 1, "jobul confirmat de Discord nu este retrimis");
  assert.equal(resumed.resumedFinalizations, 1, "finalizarea Mongo este reluata separat de livrare");
});

test("un mesaj trimis a carui confirmare nu s-a putut salva este doar finalizat la urmatoarea golire a cozii", async () => {
  const store = makeStore();
  const runtime = createOutboxRuntime({
    NotificationOutboxModel: store.model,
    NotificationOutboxSentModel: store.sentModel,
    withMongoRetry: async <T>(fn: () => Promise<T>) => fn(),
    logger: () => undefined
  });
  const { client, sentPayloads } = makeChannel();
  const delivery = makeDelivery(false);
  const drain = () => runtime.drainOutbox({
    isStillSubscribed: async () => true,
    deliver: job => delivery.deliver(client, job), recordDeadLetter: async () => undefined, maxAttempts: 5, backoffMs: 1000, limit: 5
  });
  await runtime.enqueueOutbox({ guildId: "g1", channelId: "c1", kind: "update", payload: { embeds: [{ title: "Patch 1.2" }] } });
  const { updateOne } = store.model;
  store.model.updateOne = async () => { throw new Error("baza de date a cazut"); };
  await drain();
  store.model.updateOne = updateOne;
  delete itemAt(store.jobs, 0).lockedUntil;
  await drain();
  assert.equal(sentPayloads.length, 1);
  assert.equal(await store.model.countDocuments(), 0);
});
