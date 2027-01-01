import { shownText } from "../../shared/language/botLanguage.js";
import test from "node:test";
import assert from "node:assert/strict";
import { listOf, recordOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import { createSeenRepository } from "../../features/seen-items/seenRepository.js";
import { dlcSeenDedupKey } from "../../features/seen-items/seenDlcKeys.js";
import { itemAt } from "../itemAt.js";
import { requiredNumber, requiredText } from "../requiredValues.js";

test("dlcSeenDedupKey: codificare structurala fara coliziuni pentru valori cu delimitatori obisnuiti; sursa ramane text (audit, #10)", () => {
  assert.notEqual(dlcSeenDedupKey("a b", "c"), dlcSeenDedupKey("a", "b c"), "un delimitator de spatiu ar fi produs coliziune; JSON.stringify nu");
  assert.notEqual(dlcSeenDedupKey("x", "name:dlc unu"), dlcSeenDedupKey("x name:dlc", "unu"));
  assert.equal(dlcSeenDedupKey("730", "111"), dlcSeenDedupKey("730", "111"), "aceeasi pereche => aceeasi cheie");
  assert.equal(dlcSeenDedupKey("g", "d").includes(String.fromCharCode(0)), false, "cheia nu contine byte NUL");
});

type MongoCall = { filter: unknown; update: unknown; opts?: unknown };

function makeFakeDeps(opts?: { seenHashes?: string[]; knownUpdateIds?: string[]; seenDiscountsAt?: Date; seenRefreshFails?: boolean; latestPublishedAt?: Date; previousSeenError?: Error; guildSubscribed?: boolean; seenDlcKeys?: string[]; configuredChannel?: string }) {
  const calls: MongoCall[] = [];
  const existsCalls: unknown[] = [];
  let updateOneCallCount = 0;
  const seenDiscountRefreshes: MongoCall[] = [];
  const seenDiscountBulk: Array<{ ops: unknown[]; opts?: unknown }> = [];
  const seenDiscountFinds: unknown[] = [];
  const seenUpdateBulk: Array<{ ops: unknown[]; opts?: unknown }> = [];
  const seenDlcBulk: Array<{ ops: unknown[]; opts?: unknown }> = [];
  const seenDlcFinds: unknown[] = [];
  const adminAlerts: Array<{ kind: string; title: string; body: unknown; guildId?: string | undefined }> = [];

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
    find: (filter: unknown) => ({
      lean: async () => {
        const asked = listOf(valueAt(filter, "updateId", "$in"));
        if (asked.length) return (opts?.knownUpdateIds ?? []).filter(updateId => asked.includes(updateId)).map(updateId => ({ gameKey: "fortnite", updateId }));
        if (opts?.previousSeenError) throw opts.previousSeenError;
        return opts?.latestPublishedAt ? [{ publishedAt: opts.latestPublishedAt }] : [];
      }
    }),
    bulkWrite: async (ops: unknown[], mongoOpts?: unknown) => {
      seenUpdateBulk.push({ ops, opts: mongoOpts });
      return { upsertedCount: ops.length };
    }
  };

  const GuildSeenDlcModel = {
    find: (filter: unknown, _projection?: unknown) => {
      seenDlcFinds.push(filter);
      return { lean: async () => (opts?.seenDlcKeys ?? []).map(dlcKey => ({ gameKey: "cs2", dlcKey })) };
    },
    bulkWrite: async (ops: unknown[], mongoOpts?: unknown) => {
      seenDlcBulk.push({ ops, opts: mongoOpts });
      return { upsertedCount: ops.length };
    }
  };

  const repo = createSeenRepository({
    GuildModel: GuildModel as Parameters<typeof createSeenRepository>[0]["GuildModel"],
    GuildSeenDiscountModel: GuildSeenDiscountModel as Parameters<typeof createSeenRepository>[0]["GuildSeenDiscountModel"],
    GuildSeenUpdateModel: GuildSeenUpdateModel as Parameters<typeof createSeenRepository>[0]["GuildSeenUpdateModel"],
    GuildSeenDlcModel: GuildSeenDlcModel as Parameters<typeof createSeenRepository>[0]["GuildSeenDlcModel"],
    SEEN_PER_GAME_LIMIT: 20,
    DEALS_HISTORY_LIMIT: 300,
    OP_UPDATE_OPTS: { strict: false },
    adminAlert: async (kind, title, body, guildId) => {
      adminAlerts.push({ kind, title: shownText(title), body: typeof body === "function" ? requiredText(body()) : body, guildId });
    }
  });

  return { repo, calls, existsCalls, seenDiscountRefreshes, seenDiscountFinds, seenDiscountBulk, seenUpdateBulk, seenDlcBulk, seenDlcFinds, adminAlerts, count: () => updateOneCallCount };
}

test("canAnnounce*: cere abonarea activa pe acelasi canal si fara linie de start in lucru, apoi intreaba daca noutatea e vazuta", async () => {
  const kinds = [
    { ask: (h: ReturnType<typeof makeFakeDeps>) => h.repo.canAnnounceUpdate("g1", "canal", { gameKey: "fortnite", updateId: "u" }), guard: { subscribed: true, notificationChannelId: "canal", updatesInitializing: { $ne: true } } },
    { ask: (h: ReturnType<typeof makeFakeDeps>) => h.repo.canAnnounceDiscount("g1", "canal", "u"), guard: { discountsSubscribed: true, discountChannelId: "canal", discountsInitializing: { $ne: true } } },
    { ask: (h: ReturnType<typeof makeFakeDeps>) => h.repo.canAnnounceDlc("g1", "canal", "cs2", "u"), guard: { dlcSubscribed: true, dlcChannelId: "canal", dlcInitializing: { $ne: true } } }
  ];
  for (const { ask, guard } of kinds) {
    const fresh = makeFakeDeps();
    assert.equal(await ask(fresh), true);
    assert.deepEqual(fresh.existsCalls, [{ _id: "g1", ...guard }]);
    assert.deepEqual([fresh.seenUpdateBulk, fresh.seenDiscountBulk, fresh.seenDlcBulk], [[], [], []], "intrebarea nu marcheaza nimic");
    assert.equal(await ask(makeFakeDeps({ guildSubscribed: false })), false);
    assert.equal(await ask(makeFakeDeps({ knownUpdateIds: ["u"], seenHashes: ["u"], seenDlcKeys: ["u"] })), false);
  }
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
  assert.equal(itemAt(seenDlcBulk, 0).ops.length, 2, "intrarile duplicate si cele invalide sunt excluse");

  const empty = makeFakeDeps();
  await empty.repo.seedSeenDlcs("g1", [{ gameKey: "", dlcKey: "" }]);
  assert.equal(empty.seenDlcBulk.length, 0, "fara intrari valide nu atinge colectia");
});

test("loadSeenDlcs intoarce perechile joc-DLC vazute de server, o singura citire pentru toate jocurile", async () => {
  const { repo, seenDlcFinds } = makeFakeDeps({ seenDlcKeys: ["a", "b"] });
  assert.deepEqual(await repo.loadSeenDlcs("g1"), [{ gameKey: "cs2", dlcKey: "a" }, { gameKey: "cs2", dlcKey: "b" }]);
  assert.deepEqual(seenDlcFinds, [{ guildId: "g1" }]);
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
  const ops = listOf(itemAt(seenUpdateBulk, 0).ops);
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
  const ops = listOf(itemAt(seenDiscountBulk, 0).ops);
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

  const { repo, calls, adminAlerts } = makeFakeDeps();

  await repo.disableUpdatesForChannelError("g1", "ch1", "Missing Access");

  assert.equal(calls.length, 1);
  const setDoc = recordOf(valueAt(calls[0], "update", "$set"));
  assert.equal(setDoc.subscribed, false);
  assert.equal(setDoc.notificationChannelId, null);
  assert.equal(setDoc.updatesInitializing, false);
  assert.equal(valueAt(setDoc, "updatesLastError", "message"), "Missing Access");
  assert.equal(valueAt(setDoc, "updatesLastError", "channelId"), "ch1");
  assert.ok(valueAt(setDoc, "updatesLastError", "at") instanceof Date);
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
    assert.deepEqual(itemAt(calls, 0).filter, { _id: "g1", [field]: "canal-vechi" }, method);
    assert.deepEqual(adminAlerts, [], "adminul nu primeste alerta de oprire cand nu s-a oprit nimic");
    await repo[method]("g1", "canal-nou", "Unknown Channel");
    assert.equal(adminAlerts.length, 1, method);
  }
});

test("canAnnounceUpdate: un update publicat cu mult inaintea celui mai nou cunoscut se retine ca vazut, dar nu se anunta", async () => {
  const day = 86_400_000;
  const latestPublishedAt = new Date(Date.now() - 10 * day);
  const older = new Date(Date.now() - 30 * day).toISOString();
  const newer = new Date(Date.now() - 9 * day).toISOString();
  const ask = (h: ReturnType<typeof makeFakeDeps>, publishedAt: string) => h.repo.canAnnounceUpdate("g1", "ch1", { gameKey: "cs2", updateId: "u", publishedAt });

  const stale = makeFakeDeps({ latestPublishedAt });
  assert.equal(await ask(stale, older), false);
  assert.deepEqual(valueAt(stale.seenUpdateBulk, 0, "ops", 0, "updateOne", "update", "$setOnInsert", "publishedAt"), new Date(older));
  assert.equal(await ask(makeFakeDeps({ latestPublishedAt }), newer), true);
  assert.equal(await ask(makeFakeDeps({ latestPublishedAt }), ""), true);
  assert.equal(await ask(makeFakeDeps(), older), true);
  assert.equal(await ask(makeFakeDeps({ previousSeenError: new Error("mongo") }), older), true);
});

test("canAnnounceUpdate: articolul vazut deja sub identificatorul celeilalte surse nu se anunta, dar ii retine si identificatorul nou", async () => {
  const idsOf = (h: ReturnType<typeof makeFakeDeps>) => listOf(valueAt(h.seenUpdateBulk, 0, "ops")).map(op => valueAt(op, "updateOne", "filter", "updateId"));
  const article = { gameKey: "fortnite", updateId: "slug", aliasIds: ["hash-titlu", "slug"] };
  const announced = makeFakeDeps({ knownUpdateIds: ["hash-titlu"] });
  assert.equal(await announced.repo.canAnnounceUpdate("g1", "ch1", article), false);
  assert.deepEqual(idsOf(announced), ["slug", "hash-titlu"]);
  const fresh = makeFakeDeps();
  assert.equal(await fresh.repo.canAnnounceUpdate("g1", "ch1", article), true);
  await fresh.repo.seedSeenUpdates("g1", [article]);
  assert.deepEqual(idsOf(fresh), ["slug", "hash-titlu"]);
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
  assert.ok(requiredNumber(published(1)) <= Date.now());
  assert.equal(published(2), undefined);
});

test("o oferta inca activa nu este uitata: data ei se reinnoieste dupa 7 zile, inainte sa expire", async () => {
  const day = 86_400_000;
  const old = makeFakeDeps({ seenHashes: ["h1", "h2"], seenDiscountsAt: new Date(Date.now() - 8 * day) });
  assert.deepEqual(await old.repo.loadSeenDiscountHashes("g1", ["h1"]), ["h1"]);
  assert.equal(old.seenDiscountRefreshes.length, 1);
  assert.deepEqual(itemAt(old.seenDiscountRefreshes, 0).filter, { guildId: "g1", dealHash: { $in: ["h1"] } });
  const renewedAt = valueAt(itemAt(old.seenDiscountRefreshes, 0).update, "$set", "seenAt");
  assert.ok(renewedAt instanceof Date && Date.now() - renewedAt.getTime() < day);

  const recent = makeFakeDeps({ seenHashes: ["h1"], seenDiscountsAt: new Date(Date.now() - 2 * day) });
  await recent.repo.loadSeenDiscountHashes("g1", ["h1"]);
  assert.equal(recent.seenDiscountRefreshes.length, 0, "fara scrieri la fiecare ciclu");

  const failing = makeFakeDeps({ seenHashes: ["h1"], seenDiscountsAt: new Date(Date.now() - 8 * day), seenRefreshFails: true });
  assert.deepEqual(await failing.repo.loadSeenDiscountHashes("g1", ["h1"]), ["h1"], "o reinnoire esuata nu opreste ciclul");
});
