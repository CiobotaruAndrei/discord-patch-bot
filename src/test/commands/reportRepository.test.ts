import test from "node:test";
import assert from "node:assert/strict";
import { createReportRepository } from "../../features/feedback/reportRepository.js";

function memoryModel() {
  const docs: Array<Record<string, unknown>> = [];
  return {
    docs,
    create: async (doc: Record<string, unknown>) => {
      const saved = { ...doc, _id: String(docs.length + 1).padStart(24, "0") };
      docs.push(saved);
      return saved;
    },
    findOne: (filter: Record<string, unknown>) => ({
      lean: async () => docs.find(doc => Object.entries(filter).every(([key, value]) => doc[key] === value)) ?? null
    }),
    find: (filter: Record<string, unknown>) => ({
      sort: () => ({
        limit: () => ({ lean: async () => docs.filter(doc => Object.entries(filter).every(([key, value]) => doc[key] === value)) })
      })
    }),
    deleteOne: async (filter: Record<string, unknown>) => {
      const index = docs.findIndex(doc => Object.entries(filter).every(([key, value]) => doc[key] === value));
      if (index < 0) return { deletedCount: 0 };
      docs.splice(index, 1);
      return { deletedCount: 1 };
    }
  };
}

test("repository-ul deduplica bugurile si izoleaza colectiile la listare si stergere", async () => {
  const bugs = memoryModel();
  const complaints = memoryModel();
  const repository = createReportRepository({
    BugReportModel: bugs,
    UserComplaintModel: complaints,
    withMongoRetry: async fn => fn()
  });
  const first = await repository.saveBug({ guildId: "g1", reportType: "source", gameKey: "cs2", description: "Nu merge", authorId: "u1" });
  const duplicate = await repository.saveBug({ guildId: "g1", reportType: "SOURCE", gameKey: "CS2", description: "nu   merge", authorId: "u2" });
  await repository.saveComplaint({ guildId: "g1", reporterId: "u1", targetId: "u3", reason: "spam" });
  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.equal((await repository.listBugs("g1")).length, 1);
  assert.equal((await repository.listComplaints("g1")).length, 1);
  assert.equal(await repository.removeBug("g1", first.record.id), true);
  assert.equal((await repository.listComplaints("g1")).length, 1);
});

test("un ID care nu poate exista este raportat ca lipsa, fara interogare", async () => {
  const failing = { ...memoryModel(), deleteOne: async () => { throw new Error("CastError"); } };
  const repository = createReportRepository({ BugReportModel: failing, UserComplaintModel: failing, withMongoRetry: async fn => fn() });
  for (const id of ["abc", "", "z".repeat(24)]) {
    assert.equal(await repository.removeBug("g1", id), false);
    assert.equal(await repository.removeComplaint("g1", id), false);
  }
});

test("doi membri pot reclama aceeasi persoana cu acelasi motiv, dar acelasi membru nu de doua ori", async () => {
  const complaints = memoryModel();
  const repository = createReportRepository({ BugReportModel: memoryModel(), UserComplaintModel: complaints, withMongoRetry: async fn => fn() });
  const send = (reporterId: string) => repository.saveComplaint({ guildId: "g1", reporterId, targetId: "u3", reason: "spam" });
  assert.equal((await send("u1")).created, true);
  assert.equal((await send("u2")).created, true);
  assert.equal((await send("u1")).created, false);
  assert.equal(complaints.docs.length, 2);
});
