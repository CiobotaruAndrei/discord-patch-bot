import test from "node:test";
import assert from "node:assert/strict";
import { createOutboxRepository } from "../../features/notification-outbox/outboxRepository.js";
import { makeFakeModel } from "../outboxTestKit.js";
import type { OutboxJob } from "../../features/notification-delivery/outboxTypes.js";
import { recordOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";

function makeRepo(jobs: OutboxJob[]) {
  const fake = makeFakeModel(jobs);
  const repository = createOutboxRepository({
    NotificationOutboxModel: fake.model,
    NotificationOutboxSentModel: fake.sentModel,
    withMongoRetry: async <T>(fn: () => Promise<T>) => fn()
  });
  return { repository, fake };
}

test("claimNextJob seteaza status leased + statusChangedAt pentru joburile active si pastreaza delivered-pending la re-claim", async () => {
  const job: OutboxJob = { _id: "j1", guildId: "g1", channelId: "c1", kind: "update", payload: {}, attempts: 0 };
  const { repository, fake } = makeRepo([job]);
  const now = new Date("2026-07-13T10:00:00Z");
  await repository.claimNextJob(now, 60_000, "w1");
  const claim = fake.claims[1].update;
  assert.equal(valueAt(claim, "$set", "status"), "leased");
  assert.deepEqual(valueAt(claim, "$set", "statusChangedAt"), now);
  assert.deepEqual(valueAt(claim, "$set", "lockedUntil"), new Date(now.getTime() + 60_000));

  const pendingDelivery: OutboxJob = { _id: "j2", guildId: "g1", channelId: "c1", kind: "update", payload: {}, attempts: 0, status: "delivered-pending", deliveryAcceptedAt: now };
  const pendingRepo = makeRepo([pendingDelivery]);
  const reclaimed = await pendingRepo.repository.claimNextJob(now, 60_000, "w2");
  assert.equal(reclaimed?._id, "j2");
  assert.equal(reclaimed?.status, "delivered-pending");
  assert.equal(valueAt(pendingRepo.fake.claims[0].update, "$set", "status"), "delivered-pending");
});

test("claimNextJob exclude statusurile terminale dar accepta docuri legacy fara status", async () => {
  const { repository, fake } = makeRepo([]);
  await repository.claimNextJob(new Date(), 1000, "w1");
  assert.deepEqual(valueAt(fake.claims[0].filter, "$and", 0), { status: "delivered-pending" }, "intai revendica livrarile confirmate ramase de finalizat");
  const statusClause = valueAt(fake.claims[1].filter, "$and", 0, "$or");
  assert.deepEqual(valueAt(statusClause, 0), { status: { $in: ["queued", "leased"] } }, "apoi revendica joburile active queued/leased");
  assert.deepEqual(valueAt(statusClause, 1), { status: { $exists: false } }, "docurile de dinainte de migrarea m13 raman revendicabile");
});

test("claimNextJob prioritizeaza finalizarea livrarilor confirmate", async () => {
  const { repository, fake } = makeRepo([]);
  await repository.claimNextJob(new Date(), 1000, "w1");
  assert.deepEqual(valueAt(fake.claims[0].filter, "$and", 0), { status: "delivered-pending" });
  assert.deepEqual(valueAt(fake.claims[0].options, "sort"), { availableAt: 1 });
  assert.deepEqual(valueAt(fake.claims[1].options, "sort"), { status: 1, availableAt: 1 });
});

test("sweep-ul exclude delivered-pending inclusiv la stergerea compare-and-delete", async () => {
  const { repository, fake } = makeRepo([]);
  const at = new Date("2026-07-14T12:00:00Z");
  await repository.findStaleJobs(new Date(0), at, 10);
  await repository.deleteStaleJobIfLeaseFree("j1", at);
  assert.deepEqual(valueAt(fake.finds[0], "$and", 0, "$or", 0, "status", "$in"), ["queued", "leased"]);
  assert.deepEqual(valueAt(fake.deleted[0], "$and", 0, "$or", 0, "status", "$in"), ["queued", "leased"]);
});

test("finalizeJob scrie statusul terminal + statusChangedAt si elibereaza lease-ul intr-un singur update (finalizare atomica single-doc)", async () => {
  const job: OutboxJob = { _id: "j1", guildId: "g1", channelId: "c1", kind: "update", payload: {}, attempts: 0 };
  const { repository, fake } = makeRepo([job]);
  const now = new Date("2026-07-13T11:00:00Z");
  await repository.finalizeJob({ _id: "j1", lockedBy: "w1", leaseVersion: 3 }, "delivered", now);
  assert.equal(fake.updated.length, 1, "finalizarea e UN singur updateOne (atomic pe document)");
  const update = fake.updated[0].update;
  assert.equal(valueAt(update, "$set", "status"), "delivered");
  assert.deepEqual(valueAt(update, "$set", "statusChangedAt"), now);
  assert.deepEqual(Object.keys(recordOf(valueAt(update, "$unset"))).sort(), ["lockedBy", "lockedUntil"], "lease-ul e eliberat in acelasi update");
  assert.deepEqual(fake.updated[0].filter, { _id: "j1", lockedBy: "w1", leaseVersion: 3 }, "finalizarea e compare-and-set pe proprietarul lease-ului (nu doar _id)");
});

test("scheduleRetry readuce jobul in queued (tranzitie explicita, nu doar unset de lock)", async () => {
  const job: OutboxJob = { _id: "j1", guildId: "g1", channelId: "c1", kind: "update", payload: {}, attempts: 0 };
  const { repository, fake } = makeRepo([job]);
  await repository.scheduleRetry({ _id: "j1", lockedBy: "w1", leaseVersion: 3 }, 2, new Date());
  const update = fake.updated[0].update;
  assert.equal(valueAt(update, "$set", "status"), "queued");
  assert.equal(valueAt(update, "$set", "attempts"), 2);
  assert.deepEqual(fake.updated[0].filter, { _id: "j1", lockedBy: "w1", leaseVersion: 3 }, "reprogramarea e compare-and-set pe proprietarul lease-ului");
});

test("confirmarea livrarii se reincearca la o cadere scurta a bazei de date, ca mesajul sa nu plece de doua ori", async () => {
  const fake = makeFakeModel([]);
  const labels: (string | undefined)[] = [];
  const repository = createOutboxRepository({
    NotificationOutboxModel: fake.model,
    NotificationOutboxSentModel: fake.sentModel,
    withMongoRetry: async <T>(fn: () => Promise<T>, options?: { label?: string }) => {
      labels.push(options?.label);
      return fn();
    }
  });
  await repository.markDeliveryAccepted({ _id: "j1", lockedBy: "w1", leaseVersion: 3 }, new Date());
  assert.deepEqual(labels, ["outboxDeliveryAccepted"]);
  assert.equal(valueAt(fake.updated[0].update, "$set", "status"), "delivered-pending");
});
