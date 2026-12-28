import { shownText } from "../../shared/language/botLanguage.js";
import test from "node:test";
import assert from "node:assert/strict";
import { listOf, recordOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import { createSeenRepository } from "../../features/notifications/seenRepository.js";
import { dlcSeenDedupKey } from "../../features/notifications/seenDlcKeys.js";

test("dlcSeenDedupKey: codificare structurala fara coliziuni pentru valori cu delimitatori obisnuiti; sursa ramane text (audit, #10)", () => {
  assert.notEqual(dlcSeenDedupKey("a b", "c"), dlcSeenDedupKey("a", "b c"), "un delimitator de spatiu ar fi produs coliziune; JSON.stringify nu");
  assert.notEqual(dlcSeenDedupKey("x", "name:dlc unu"), dlcSeenDedupKey("x name:dlc", "unu"));
  assert.equal(dlcSeenDedupKey("730", "111"), dlcSeenDedupKey("730", "111"), "aceeasi pereche => aceeasi cheie");
  assert.equal(dlcSeenDedupKey("g", "d").includes(String.fromCharCode(0)), false, "cheia nu contine byte NUL");
});

type MongoCall = { filter: unknown; update: unknown; opts?: unknown };

function makeFakeDeps(opts?: { seenDiscountInserted?: boolean; seenHashes?: string[]; seenUpdateInserted?: boolean; knownUpdateIds?: string[]; failingUpdateId?: string; seenDiscountsAt?: Date; seenRefreshFails?: boolean; latestPublishedAt?: Date; previousSeenError?: Error; guildSubscribed?: boolean; seenDlcInserted?: boolean; seenDlcKeys?: string[]; configuredChannel?: string }) {
  const calls: MongoCall[] = [];
  const existsCalls: unknown[] = [];
  let updateOneCallCount = 0;
  const retryAttempts: Array<number | undefined> = [];
  const seenDiscountUpserts: MongoCall[] = [];
  const seenDiscountDeletes: unknown[] = [];
  const seenDiscountRefreshes: MongoCall[] = [];
  const seenDiscountBulk: Array<{ ops: unknown[]; opts?: unknown }> = [];
  const seenDiscountFinds: unknown[] = [];
  const seenUpdateUpserts: MongoCall[] = [];
  const seenUpdateDeletes: unknown[] = [];
  const seenUpdateBulk: Array<{ ops: unknown[]; opts?: unknown }> = [];
  const seenDlcUpserts: MongoCall[] = [];
  const seenDlcBulk: Array<{ ops: unknown[]; opts?: unknown }> = [];
  const seenDlcFinds: unknown[] = [];
  const adminAlerts: Array<{ kind: string; title: string; body: unknown; guildId?: string }> = [];

  const GuildModel = {
    updateOne: async (filter: unknown, update: unknown, mongoOpts?: unknown) => {
      updateOneCallCount++;
      calls.push({ filter, update, opts: mongoOpts });
      const wanted = ["notificationChannelId", "discountChannelId", "dlcChannelId"].map(field => valueAt(filter, field)).find(Boolean);
      const matched = opts?.configuredChannel && wanted && wanted !== opts.configuredChannel ? 0 : 1;
      return { matchedCount: matched, modifiedCount: matched };
    },
    exists: async (filter: unknown) => {
      existsCalls.push(filter);
      return opts?.guildSubscribed === false ? null : { _id: "g1" };
    }
  };

  const GuildSeenDiscountModel = {
    updateOne: async (filter: unknown, update: unknown, mongoOpts?: unknown) => {
      seenDiscountUpserts.push({ filter, update, opts: mongoOpts });
      return { upsertedCount: opts?.seenDiscountInserted === false ? 0 : 1 };
    },
    deleteOne: async (filter: unknown) => {
      seenDiscountDeletes.push(filter);
      return { deletedCount: 1 };
    },
    updateMany: async (filter: unknown, update: unknown) => {
      seenDiscountRefreshes.push({ filter, update });
      if (opts?.seenRefreshFails) throw new Error("mongo down");
      return { matchedCount: 1, modifiedCount: 1 };
    },
    find: (filter: unknown, _projection?: unknown) => {
      seenDiscountFinds.push(filter);
      return {
        lean: async () => {
          const all = (opts?.seenHashes ?? []).map(dealHash => ({ dealHash, seenAt: opts?.seenDiscountsAt }));
          const wantedHashes = valueAt(filter, "dealHash", "$in");
          if (Array.isArray(wantedHashes)) {
            const wanted = new Set(listOf(wantedHashes));
            return all.filter(doc => wanted.has(doc.dealHash));
          }
          return all;
        }
      };
    },
    bulkWrite: async (ops: unknown[], mongoOpts?: unknown) => {
      seenDiscountBulk.push({ ops, opts: mongoOpts });
      return { upsertedCount: ops.length };
    }
  };

  const GuildSeenUpdateModel = {
    find: () => ({
      lean: async () => {
        if (opts?.previousSeenError) throw opts.previousSeenError;
        return opts?.latestPublishedAt ? [{ publishedAt: opts.latestPublishedAt }] : [];
      }
    }),
    updateOne: async (filter: unknown, update: unknown, mongoOpts?: unknown) => {
      seenUpdateUpserts.push({ filter, update, opts: mongoOpts });
      const updateId = String(valueAt(filter, "updateId"));
      if (opts?.failingUpdateId === updateId) throw new Error("mongo down");
      if (opts?.knownUpdateIds?.includes(updateId)) return { upsertedCount: 0 };
      return { upsertedCount: opts?.seenUpdateInserted === false ? 0 : 1 };
    },
    deleteOne: async (filter: unknown) => {
      seenUpdateDeletes.push(filter);
      return { deletedCount: 1 };
    },
    bulkWrite: async (ops: unknown[], mongoOpts?: unknown) => {
      seenUpdateBulk.push({ ops, opts: mongoOpts });
      return { upsertedCount: ops.length };
    }
  };

  const GuildSeenDlcModel = {
    updateOne: async (filter: unknown, update: unknown, mongoOpts?: unknown) => {
      seenDlcUpserts.push({ filter, update, opts: mongoOpts });
      return { upsertedCount: opts?.seenDlcInserted === false ? 0 : 1 };
    },
    deleteOne: async () => ({ deletedCount: 1 }),
    find: (filter: unknown, _projection?: unknown) => {
      seenDlcFinds.push(filter);
      return { lean: async () => (opts?.seenDlcKeys ?? []).map(dlcKey => ({ gameKey: "cs2", dlcKey })) };
    },
    bulkWrite: async (ops: unknown[], mongoOpts?: unknown) => {
      seenDlcBulk.push({ ops, opts: mongoOpts });
      return { upsertedCount: ops.length };
    }
  };

  const withMongoRetry = async <T>(fn: () => Promise<T>, options?: { label?: string; retries?: number }): Promise<T> => {
    retryAttempts.push(options?.retries);
    return fn();
  };

  const repo = createSeenRepository({
    GuildModel: GuildModel as Parameters<typeof createSeenRepository>[0]["GuildModel"],
    GuildSeenDiscountModel: GuildSeenDiscountModel as Parameters<typeof createSeenRepository>[0]["GuildSeenDiscountModel"],
    GuildSeenUpdateModel: GuildSeenUpdateModel as Parameters<typeof createSeenRepository>[0]["GuildSeenUpdateModel"],
    GuildSeenDlcModel: GuildSeenDlcModel as Parameters<typeof createSeenRepository>[0]["GuildSeenDlcModel"],
    withMongoRetry,
    SEEN_PER_GAME_LIMIT: 20,
    DEALS_HISTORY_LIMIT: 300,
    OP_UPDATE_OPTS: { strict: false },
    adminAlert: async (kind, title, body, guildId) => {
      adminAlerts.push({ kind, title: shownText(title), body: typeof body === "function" ? String(body()) : body, guildId });
    }
  });

  return { repo, calls, existsCalls, retryAttempts, seenDiscountUpserts, seenDiscountDeletes, seenDiscountRefreshes, seenDiscountFinds, seenDiscountBulk, seenUpdateUpserts, seenUpdateDeletes, seenUpdateBulk, seenDlcUpserts, seenDlcBulk, seenDlcFinds, adminAlerts, count: () => updateOneCallCount };
}

test("claimSeenDlc: guard read (exists dlcSubscribed) + upsert atomic ca singura scriere in colectia dedicata (audit, #12)", async () => {
  const { repo, existsCalls, seenDlcUpserts } = makeFakeDeps();
  const result = await repo.claimSeenDlc("g1", "ch-dlc", "cs2", "dlc-key-1");
  assert.equal(result.matchedCount, 1, "DLC nou => matchedCount 1");
  assert.deepEqual(existsCalls[0], { _id: "g1", dlcSubscribed: true, dlcChannelId: "ch-dlc", dlcInitializing: { $ne: true } });
  assert.equal(seenDlcUpserts.length, 1);
  assert.deepEqual(seenDlcUpserts[0].filter, { guildId: "g1", gameKey: "cs2", dlcKey: "dlc-key-1" });
});

test("claimSeenDlc: DLC deja vazut (upsertedCount=0) => matchedCount 0; guild nesubscris nu face upsert (audit, #12)", async () => {
  const seen = makeFakeDeps({ seenDlcInserted: false });
  assert.equal((await seen.repo.claimSeenDlc("g1", "ch-dlc", "cs2", "dlc-key-1")).matchedCount, 0);

  const unsub = makeFakeDeps({ guildSubscribed: false });
  assert.equal((await unsub.repo.claimSeenDlc("g1", "ch-dlc", "cs2", "dlc-key-1")).matchedCount, 0);
  assert.equal(unsub.seenDlcUpserts.length, 0, "guild nesubscris nu atinge colectia de DLC");
});

test("seedSeenDlcs face bulk upsert pentru baseline si deduplica intrarile; fara intrari valide nu atinge colectia (audit, #12)", async () => {
  const { repo, seenDlcBulk } = makeFakeDeps();
  await repo.seedSeenDlcs("g1", [
    { gameKey: "cs2", dlcKey: "a" },
    { gameKey: "cs2", dlcKey: "a" },
    { gameKey: "dota", dlcKey: "b" },
    { gameKey: "", dlcKey: "c" }
  ]);
  assert.equal(seenDlcBulk.length, 1);
  assert.equal(seenDlcBulk[0].ops.length, 2, "intrarile duplicate si cele invalide sunt excluse");

  const empty = makeFakeDeps();
  await empty.repo.seedSeenDlcs("g1", [{ gameKey: "", dlcKey: "" }]);
  assert.equal(empty.seenDlcBulk.length, 0, "fara intrari valide nu atinge colectia");
});

test("loadSeenDlcs intoarce perechile joc-DLC vazute de server, o singura citire pentru toate jocurile", async () => {
  const { repo, seenDlcFinds } = makeFakeDeps({ seenDlcKeys: ["a", "b"] });
  assert.deepEqual(await repo.loadSeenDlcs("g1"), [{ gameKey: "cs2", dlcKey: "a" }, { gameKey: "cs2", dlcKey: "b" }]);
  assert.deepEqual(seenDlcFinds, [{ guildId: "g1" }]);
});

test("claimSeenUpdate: guard read (exists) pe documentul guild + upsert ca singura scriere in colectie", async () => {
  const { repo, calls, existsCalls, seenUpdateUpserts } = makeFakeDeps();

  const result = await repo.claimSeenUpdate("g1", "ch1", "cs2", "u-99");

  assert.equal(calls.length, 0, "claim-ul nu mai scrie pe documentul guild (fara stare partiala)");
  assert.equal(existsCalls.length, 1, "guard-ul este un read (exists), nu un write");
  const guard = recordOf(existsCalls[0]);
  assert.equal(guard._id, "g1");
  assert.equal(guard.subscribed, true);
  assert.equal(guard.notificationChannelId, "ch1");
  assert.deepEqual(guard.updatesInitializing, { $ne: true });

  assert.equal(seenUpdateUpserts.length, 1, "seen-claim merge in colectia dedicata (singura scriere)");
  const upsert = recordOf(seenUpdateUpserts[0]);
  assert.deepEqual(upsert.filter, { guildId: "g1", gameKey: "cs2", updateId: "u-99" });
  assert.equal(valueAt(upsert, "opts", "upsert"), true);
  assert.equal(result.matchedCount, 1, "upsertedCount=1 -> claim nou");
});

test("claimSeenUpdate: update deja vazut (upsertedCount=0) intoarce matchedCount 0", async () => {
  const { repo } = makeFakeDeps({ seenUpdateInserted: false });
  const result = await repo.claimSeenUpdate("g1", "ch1", "cs2", "u-99");
  assert.equal(result.matchedCount, 0);
});

test("claimSeenUpdate: guard nepotrivit (guild nesubscris) NU face upsert in colectie", async () => {
  const { repo, seenUpdateUpserts } = makeFakeDeps({ guildSubscribed: false });
  const result = await repo.claimSeenUpdate("g1", "ch1", "cs2", "u-99");
  assert.equal(result.matchedCount, 0, "guard nepotrivit -> claim esuat");
  assert.equal(seenUpdateUpserts.length, 0, "nu se atinge colectia daca guard-ul nu trece");
});

test("rollbackSeenUpdate sterge intrarea din colectia dedicata", async () => {
  const { repo, calls, seenUpdateDeletes } = makeFakeDeps();

  await repo.rollbackSeenUpdate("g1", "cs2", "u-99");

  assert.equal(calls.length, 0, "rollback nu mai atinge documentul guild");
  assert.equal(seenUpdateDeletes.length, 1);
  assert.deepEqual(seenUpdateDeletes[0], { guildId: "g1", gameKey: "cs2", updateId: "u-99" });
});

test("claimSeenDiscount: guard read (exists) pe documentul guild + upsert ca singura scriere in colectia dedicata", async () => {
  const { repo, calls, existsCalls, seenDiscountUpserts } = makeFakeDeps();

  const result = await repo.claimSeenDiscount("g1", "ch-d", "hash-abc");

  assert.equal(calls.length, 0, "claim-ul nu mai scrie pe documentul guild (fara stare partiala)");
  assert.equal(existsCalls.length, 1, "guard-ul este un read (exists), nu un write");
  const guard = recordOf(existsCalls[0]);
  assert.equal(guard._id, "g1");
  assert.equal(guard.discountsSubscribed, true);
  assert.equal(guard.discountChannelId, "ch-d");
  assert.deepEqual(guard.discountsInitializing, { $ne: true });

  assert.equal(seenDiscountUpserts.length, 1, "seen-claim merge in colectia dedicata (singura scriere)");
  const upsert = recordOf(seenDiscountUpserts[0]);
  assert.deepEqual(upsert.filter, { guildId: "g1", dealHash: "hash-abc" });
  assert.equal(valueAt(upsert, "opts", "upsert"), true);
  assert.equal(result.matchedCount, 1, "upsertedCount=1 -> claim nou");
});

test("claimSeenDiscount: hash deja vazut (upsertedCount=0) intoarce matchedCount 0", async () => {
  const { repo } = makeFakeDeps({ seenDiscountInserted: false });
  const result = await repo.claimSeenDiscount("g1", "ch-d", "hash-abc");
  assert.equal(result.matchedCount, 0, "deja in colectie -> nu retrimite");
});

test("rollbackSeenDiscount sterge intrarea din colectia dedicata", async () => {
  const { repo, calls, seenDiscountDeletes } = makeFakeDeps();

  await repo.rollbackSeenDiscount("g1", "hash-abc");

  assert.equal(calls.length, 0, "rollback nu mai atinge documentul guild");
  assert.equal(seenDiscountDeletes.length, 1);
  assert.deepEqual(seenDiscountDeletes[0], { guildId: "g1", dealHash: "hash-abc" });
});

test("loadSeenDiscountHashes intoarce hash-urile vazute din colectie", async () => {
  const { repo } = makeFakeDeps({ seenHashes: ["h1", "h2", "h3"] });
  const hashes = await repo.loadSeenDiscountHashes("g1");
  assert.deepEqual(hashes, ["h1", "h2", "h3"]);
});

test("loadSeenDiscountHashes cu candidati margineste query-ul cu $in (nu mai citeste tot istoricul guild-ului)", async () => {
  const { repo, seenDiscountFinds } = makeFakeDeps({ seenHashes: ["h1", "h2", "h3"] });
  const hashes = await repo.loadSeenDiscountHashes("g1", ["h2", "h9", "h2", ""]);
  assert.deepEqual(hashes, ["h2"], "intoarce doar candidatii vazuti");
  const filter = recordOf(seenDiscountFinds[0]);
  assert.equal(filter.guildId, "g1");
  assert.deepEqual(valueAt(filter, "dealHash", "$in"), ["h2", "h9"], "query marginit la candidatii dedupati si nevizi (folosind indexul unic guildId+dealHash)");
});

test("loadSeenDiscountHashes cu lista de candidati goala nu atinge colectia", async () => {
  const { repo, seenDiscountFinds } = makeFakeDeps({ seenHashes: ["h1"] });
  const hashes = await repo.loadSeenDiscountHashes("g1", []);
  assert.deepEqual(hashes, []);
  assert.equal(seenDiscountFinds.length, 0, "zero query-uri cand nu exista candidati de verificat");
});

test("loadSeenDiscountHashes fara candidati pastreaza comportamentul vechi (tot istoricul)", async () => {
  const { repo, seenDiscountFinds } = makeFakeDeps({ seenHashes: ["h1", "h2"] });
  const hashes = await repo.loadSeenDiscountHashes("g1");
  assert.deepEqual(hashes, ["h1", "h2"]);
  const filter = recordOf(seenDiscountFinds[0]);
  assert.equal(filter.dealHash, undefined, "fara conditie pe dealHash cand candidatii lipsesc");
});

test("seedSeenUpdates face bulk upsert pentru baseline-ul abonarii (skip intrari invalide)", async () => {
  const { repo, seenUpdateBulk } = makeFakeDeps();
  await repo.seedSeenUpdates("g1", [
    { gameKey: "cs2", updateId: "u-1" },
    { gameKey: "dota", updateId: "u-2" },
    { gameKey: "", updateId: "u-3" }
  ]);
  assert.equal(seenUpdateBulk.length, 1, "un singur bulkWrite");
  const ops = listOf(seenUpdateBulk[0].ops);
  assert.equal(ops.length, 2, "intrarea cu gameKey gol e sarita");
  assert.deepEqual(valueAt(ops, 0, "updateOne", "filter"), { guildId: "g1", gameKey: "cs2", updateId: "u-1" });
  assert.equal(valueAt(ops, 0, "updateOne", "upsert"), true);
  assert.ok(valueAt(ops, 0, "updateOne", "update", "$setOnInsert", "seenAt") instanceof Date);
});

test("seedSeenUpdates fara intrari valide nu atinge colectia", async () => {
  const { repo, seenUpdateBulk } = makeFakeDeps();
  await repo.seedSeenUpdates("g1", []);
  assert.equal(seenUpdateBulk.length, 0);
});

test("seedSeenDiscounts face bulk upsert si deduplica hash-urile", async () => {
  const { repo, seenDiscountBulk } = makeFakeDeps();
  await repo.seedSeenDiscounts("g1", ["h1", "h2", "h1", ""]);
  assert.equal(seenDiscountBulk.length, 1, "un singur bulkWrite");
  const ops = listOf(seenDiscountBulk[0].ops);
  assert.equal(ops.length, 2, "hash duplicat si gol eliminate");
  assert.deepEqual(valueAt(ops, 0, "updateOne", "filter"), { guildId: "g1", dealHash: "h1" });
  assert.equal(valueAt(ops, 0, "updateOne", "upsert"), true);
});

test("seedSeenDiscounts fara hash-uri valide nu atinge colectia", async () => {
  const { repo, seenDiscountBulk } = makeFakeDeps();
  await repo.seedSeenDiscounts("g1", ["", ""]);
  assert.equal(seenDiscountBulk.length, 0);
});

test("disableUpdatesForChannelError writes the error metadata and clears subscription state", async () => {

  const { repo, calls, retryAttempts, adminAlerts } = makeFakeDeps();

  await repo.disableUpdatesForChannelError("g1", "ch1", "Missing Access");

  assert.equal(calls.length, 1);
  const setDoc = recordOf(valueAt(calls[0], "update", "$set"));
  assert.equal(setDoc.subscribed, false);
  assert.equal(setDoc.notificationChannelId, null);
  assert.equal(setDoc.updatesInitializing, false);
  assert.equal(valueAt(setDoc, "updatesLastError", "message"), "Missing Access");
  assert.equal(valueAt(setDoc, "updatesLastError", "channelId"), "ch1");
  assert.ok(valueAt(setDoc, "updatesLastError", "at") instanceof Date);
  assert.equal(retryAttempts.length, 0, "disable path does NOT need withMongoRetry");
  assert.deepEqual(adminAlerts.map(alert => ({ kind: alert.kind, guildId: alert.guildId })), [
    { kind: "discord:updates-channel-disabled", guildId: "g1" }
  ]);
});

test("disableDiscountsForChannelError mirrors disableUpdatesForChannelError on the discounts schema", async () => {
  const { repo, calls, adminAlerts } = makeFakeDeps();

  await repo.disableDiscountsForChannelError("g1", "ch-d", "Unknown Channel");

  assert.equal(calls.length, 1);
  const setDoc = recordOf(valueAt(calls[0], "update", "$set"));
  assert.equal(setDoc.discountsSubscribed, false);
  assert.equal(setDoc.discountChannelId, null);
  assert.equal(setDoc.discountsInitializing, false);
  assert.equal(valueAt(setDoc, "discountsLastError", "message"), "Unknown Channel");
  assert.deepEqual(adminAlerts.map(alert => ({ kind: alert.kind, guildId: alert.guildId })), [
    { kind: "discord:discounts-channel-disabled", guildId: "g1" }
  ]);
});

test("o eroare pe canalul vechi nu opreste notificarile mutate intre timp pe alt canal", async () => {
  for (const [method, field] of [
    ["disableUpdatesForChannelError", "notificationChannelId"],
    ["disableDiscountsForChannelError", "discountChannelId"],
    ["disableDlcForChannelError", "dlcChannelId"]
  ] as const) {
    const { repo, calls, adminAlerts } = makeFakeDeps({ configuredChannel: "canal-nou" });
    await repo[method]("g1", "canal-vechi", "Unknown Channel");
    assert.deepEqual(calls[0].filter, { _id: "g1", [field]: "canal-vechi" }, method);
    assert.deepEqual(adminAlerts, [], "adminul nu primeste alerta de oprire cand nu s-a oprit nimic");
    await repo[method]("g1", "canal-nou", "Unknown Channel");
    assert.equal(adminAlerts.length, 1, method);
  }
});

test("claimSeenUpdate: un update publicat cu mult inaintea celui mai nou update cunoscut este retinut ca vazut, dar nu se anunta", async () => {
  const day = 86_400_000;
  const latestPublishedAt = new Date(Date.now() - 10 * day);
  const older = new Date(Date.now() - 30 * day).toISOString();
  const newer = new Date(Date.now() - 9 * day).toISOString();

  const stale = makeFakeDeps({ latestPublishedAt });
  assert.equal((await stale.repo.claimSeenUpdate("g1", "ch1", "cs2", "vechi", older)).matchedCount, 0);
  assert.equal(stale.seenUpdateUpserts.length, 1);
  assert.deepEqual(valueAt(stale.seenUpdateUpserts, 0, "update", "$setOnInsert", "publishedAt"), new Date(older));

  assert.equal((await makeFakeDeps({ latestPublishedAt }).repo.claimSeenUpdate("g1", "ch1", "cs2", "nou", newer)).matchedCount, 1);
  assert.equal((await makeFakeDeps({ latestPublishedAt }).repo.claimSeenUpdate("g1", "ch1", "cs2", "fara-data", "")).matchedCount, 1);
  assert.equal((await makeFakeDeps().repo.claimSeenUpdate("g1", "ch1", "cs2", "primul", older)).matchedCount, 1);
  assert.equal((await makeFakeDeps({ previousSeenError: new Error("mongo") }).repo.claimSeenUpdate("g1", "ch1", "cs2", "eroare", older)).matchedCount, 1);
});

test("seedSeenUpdates retine data publicarii, iar o data din viitor nu trece de momentul curent", async () => {
  const { repo, seenUpdateBulk } = makeFakeDeps();
  const monthOld = new Date(Date.now() - 30 * 86_400_000);
  await repo.seedSeenUpdates("g1", [
    { gameKey: "cs2", updateId: "vechi", publishedAt: monthOld.toISOString() },
    { gameKey: "cs2", updateId: "viitor", publishedAt: new Date(Date.now() + 86_400_000) },
    { gameKey: "cs2", updateId: "fara-data" }
  ]);
  const published = (index: number) => valueAt(seenUpdateBulk, 0, "ops", index, "updateOne", "update", "$setOnInsert", "publishedAt");
  assert.deepEqual(published(0), monthOld);
  assert.ok(Number(published(1)) <= Date.now());
  assert.equal(published(2), undefined);
});

test("claimSeenUpdate: acelasi articol vazut deja sub identificatorul celeilalte surse nu se anunta din nou", async () => {
  const idsOf = (calls: MongoCall[]) => calls.map(call => valueAt(call, "filter", "updateId"));

  const fresh = makeFakeDeps();
  assert.equal((await fresh.repo.claimSeenUpdate("g1", "ch1", "fortnite", "slug", null, ["hash-titlu", "slug"])).matchedCount, 1);
  assert.deepEqual(idsOf(fresh.seenUpdateUpserts), ["slug", "hash-titlu"], "ambii identificatori raman retinuti");

  const announcedByFallback = makeFakeDeps({ knownUpdateIds: ["hash-titlu"] });
  assert.equal((await announcedByFallback.repo.claimSeenUpdate("g1", "ch1", "fortnite", "slug", null, ["hash-titlu"])).matchedCount, 0);
  assert.equal(announcedByFallback.seenUpdateDeletes.length, 0, "articolul ramane retinut si sub identificatorul nou");
});

test("claimSeenUpdate: o eroare la al doilea identificator elibereaza articolul pentru reincercare", async () => {
  const { repo, seenUpdateDeletes } = makeFakeDeps({ failingUpdateId: "alias-2" });
  await assert.rejects(repo.claimSeenUpdate("g1", "ch1", "fortnite", "slug", null, ["alias-1", "alias-2"]), /mongo down/);
  assert.deepEqual(seenUpdateDeletes.map(filter => valueAt(filter, "updateId")), ["alias-1", "slug"]);
});

test("rollbackSeenUpdate si seedSeenUpdates acopera toti identificatorii articolului", async () => {
  const { repo, seenUpdateDeletes, seenUpdateBulk } = makeFakeDeps();
  await repo.rollbackSeenUpdate("g1", "fortnite", "slug", ["hash-titlu"]);
  assert.deepEqual(seenUpdateDeletes.map(filter => valueAt(filter, "updateId")), ["hash-titlu", "slug"]);
  await repo.seedSeenUpdates("g1", [{ gameKey: "fortnite", updateId: "slug", aliasIds: ["hash-titlu"] }]);
  assert.deepEqual(seenUpdateBulk[0].ops.map(op => valueAt(op, "updateOne", "filter", "updateId")), ["slug", "hash-titlu"]);
});

test("o oferta inca activa nu este uitata: data ei se reinnoieste dupa 7 zile, inainte sa expire", async () => {
  const day = 86_400_000;
  const old = makeFakeDeps({ seenHashes: ["h1", "h2"], seenDiscountsAt: new Date(Date.now() - 8 * day) });
  assert.deepEqual(await old.repo.loadSeenDiscountHashes("g1", ["h1"]), ["h1"]);
  assert.equal(old.seenDiscountRefreshes.length, 1);
  assert.deepEqual(old.seenDiscountRefreshes[0].filter, { guildId: "g1", dealHash: { $in: ["h1"] } });
  const renewedAt = valueAt(old.seenDiscountRefreshes[0].update, "$set", "seenAt");
  assert.ok(renewedAt instanceof Date && Date.now() - renewedAt.getTime() < day);

  const recent = makeFakeDeps({ seenHashes: ["h1"], seenDiscountsAt: new Date(Date.now() - 2 * day) });
  await recent.repo.loadSeenDiscountHashes("g1", ["h1"]);
  assert.equal(recent.seenDiscountRefreshes.length, 0, "fara scrieri la fiecare ciclu");

  const failing = makeFakeDeps({ seenHashes: ["h1"], seenDiscountsAt: new Date(Date.now() - 8 * day), seenRefreshFails: true });
  assert.deepEqual(await failing.repo.loadSeenDiscountHashes("g1", ["h1"]), ["h1"], "o reinnoire esuata nu opreste ciclul");
});
