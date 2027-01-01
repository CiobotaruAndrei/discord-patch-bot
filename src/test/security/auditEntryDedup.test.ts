import { silentFailures } from "../silentFailures.js";
import { authorId } from "./authoredBy.js";
import test from "node:test";
import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import { AUTHOR_RETRY_DELAYS_MS } from "../../shared/changeAuthor.js";
import { recordOf } from "../../shared/unknownValues.js";
import assert from "node:assert/strict";

import { HANDLED_CHANGE_TTL_MS, createHandledChanges } from "../../features/change-review/handledChanges.js";
import { adaptProtectedResourceGuild } from "../../app/runtime/protectedResourceGuildAdapter.js";
import { moduleContext } from "../moduleContextStub.js";
import { requiredText } from "../requiredValues.js";

const NO_TRACKING = { found: () => undefined, settle: async () => undefined };

const NOW = Date.parse("2026-08-25T12:00:00.000Z");

function claimStore() {
  const docs = new Map<string, Record<string, unknown>>();
  return {
    docs,
    find: () => ({ lean: async () => [...docs.values()] }),
    async updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) {
      const id = requiredText(filter._id);
      if (docs.has(id)) return { matchedCount: 1, modifiedCount: 0 };
      if (!options?.upsert || !update.$setOnInsert) return { matchedCount: 0, modifiedCount: 0 };
      docs.set(id, recordOf(update.$setOnInsert));
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    }
  };
}

function guildWith(entries: Array<{ id: string; executor: string; at: number }>, attempts: number[] = []) {
  return moduleContext<object>({
    id: "g1",
    ownerId: "owner-1",
    fetchAuditLogs: async () => {
      attempts.push(attempts.length);
      return {
        entries: new Map(entries.map(entry => [entry.id, {
          id: entry.id,
          executor: { id: entry.executor },
          target: { id: "res-1" },
          createdTimestamp: entry.at
        }]))
      };
    }
  });
}

test("o intrare deja corelata nu mai poate fi atribuita a doua oara, nici dupa restart (F-23)", async () => {
  const store = claimStore();
  const claim = createHandledChanges(store, () => undefined);
  const entries = [{ id: "a1", executor: "mod-1", at: NOW }];

  const first = adaptProtectedResourceGuild(guildWith(entries), "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), {
    claimAuditEntry: (guildId, entryId) => claim.claim(guildId, entryId, new Date(NOW)),
    wait: async () => undefined, tracker: NO_TRACKING
  });
  assert.equal(await authorId(first.findAuditActor("res-1", [12])), "mod-1");

  const afterRestart = adaptProtectedResourceGuild(guildWith(entries), "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), {
    claimAuditEntry: (guildId, entryId) => claim.claim(guildId, entryId, new Date(NOW)),
    wait: async () => undefined, tracker: NO_TRACKING
  });

  assert.equal(await authorId(afterRestart.findAuditActor("res-1", [12])), null,
    "setul in memorie se pierde la repornire, deci aceeasi intrare ar fi fost atribuita din nou");
});

test("dedupul persistent supravietuieste golirii setului din memorie (F-23)", async () => {
  const store = claimStore();
  const claim = createHandledChanges(store, () => undefined);
  const entries = [{ id: "a1", executor: "mod-1", at: NOW }];
  const memory = new Set<string>();
  const deps = {
    claimAuditEntry: (guildId: string, entryId: string) => claim.claim(guildId, entryId, new Date(NOW)),
    wait: async () => undefined, tracker: NO_TRACKING
  };

  const guild = adaptProtectedResourceGuild(guildWith(entries), "g1", createOwnStructureChanges(), silentFailures, NOW, memory, deps);
  await authorId(guild.findAuditActor("res-1", [12]));
  memory.clear();

  assert.equal(await authorId(guild.findAuditActor("res-1", [12])), null);
});

test("revendicarea are TTL cel putin cat fereastra de corelare (F-23)", async () => {
  const store = claimStore();
  await createHandledChanges(store, () => undefined).claim("g1", "a1", new Date(NOW));

  const stored = store.docs.get("g1:a1");
  const expiresAt = stored?.expiresAt;
  assert.ok(expiresAt instanceof Date, "claim-ul are expiresAt");

  assert.equal(expiresAt.getTime() - NOW, HANDLED_CHANGE_TTL_MS);
  assert.ok(HANDLED_CHANGE_TTL_MS > 60_000, "fereastra de corelare e de un minut, deci revendicarea trebuie sa o depaseasca");
});

test("corelarea reincearca inainte sa declare autorul lipsa (F-23)", async () => {
  const attempts: number[] = [];
  let calls = 0;
  const guild = moduleContext<object>({
    id: "g1",
    ownerId: "owner-1",
    fetchAuditLogs: async () => {
      attempts.push(calls);
      calls += 1;
      if (calls < 3) return { entries: new Map<string, never>() };
      return {
        entries: new Map([["a1", {
          id: "a1", executor: { id: "intarziat" }, target: { id: "res-1" }, createdTimestamp: NOW
        }]])
      };
    }
  });

  const adapted = adaptProtectedResourceGuild(guild, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: async () => undefined, tracker: NO_TRACKING });

  assert.equal(await authorId(adapted.findAuditActor("res-1", [12])), "intarziat",
    "evenimentul de gateway poate sosi inaintea intrarii din Audit Log");
  assert.ok(attempts.length >= 3, "fara reincercari, o intrare intarziata ramane neatribuita");
});

test("dupa toate reincercarile fara rezultat, autorul ramane necunoscut (F-23)", async () => {
  const attempts: number[] = [];
  const adapted = adaptProtectedResourceGuild(guildWith([], attempts), "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: async () => undefined, tracker: NO_TRACKING });

  assert.equal(await authorId(adapted.findAuditActor("res-1", [12])), null);
  assert.equal(attempts.length, AUTHOR_RETRY_DELAYS_MS.length, "se reincearca de cateva ori, apoi se renunta");
});

test("ambiguitatea ramane refuzata conservator, chiar cu dedup persistent (F-23)", async () => {
  const store = claimStore();
  const claim = createHandledChanges(store, () => undefined);
  const guild = guildWith([
    { id: "a1", executor: "mod-1", at: NOW },
    { id: "a2", executor: "mod-2", at: NOW - 500 }
  ]);

  const adapted = adaptProtectedResourceGuild(guild, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), {
    claimAuditEntry: (guildId, entryId) => claim.claim(guildId, entryId, new Date(NOW)),
    wait: async () => undefined, tracker: NO_TRACKING
  });

  assert.equal(await authorId(adapted.findAuditActor("res-1", [12])), null, "doi executanti in aceeasi fereastra raman ambigui");
  assert.equal(store.docs.size, 0, "o corelare refuzata nu are voie sa consume revendicarea");
});

test("cand revendicarea persistenta esueaza, corelarea nu se blocheaza (F-23)", async () => {
  const adapted = adaptProtectedResourceGuild(
    guildWith([{ id: "a1", executor: "mod-1", at: NOW }]), "g1",
    createOwnStructureChanges(), silentFailures, NOW,
    new Set(),
    { claimAuditEntry: async () => { throw new Error("Mongo indisponibil"); }, wait: async () => undefined, tracker: NO_TRACKING }
  );

  assert.equal(await authorId(adapted.findAuditActor("res-1", [12])), "mod-1",
    "o baza de date indisponibila nu trebuie sa opreasca protectia; dedupul in memorie ramane plasa de siguranta");
});
