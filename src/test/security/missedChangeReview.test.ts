import test from "node:test";
import assert from "node:assert/strict";
import { AuditLogEvent } from "discord.js";

import { createMissedChangeReview } from "../../features/change-review/missedChangeReview.js";
import type { ReviewCoverage } from "../../features/change-review/reviewCoverage.js";
import { missedChangeNote } from "../../features/change-review/missedChangeNote.js";
import { missedChangeSteps, withStepAccepted } from "../../features/protected-resources/missedChangeSteps.js";
import { captureSnapshot } from "../../features/resource-state/resourceState.js";
import { findMissedChangeAuthor } from "../../shared/changeAuthor.js";
import { timeNow } from "../../shared/clock.js";
import { recordOf } from "../../shared/unknownValues.js";
import { itemAt } from "../itemAt.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type Situation = { guardEnabled: boolean; raidConfirmed: boolean; unavailable?: boolean };

function review(situation: Situation, options: { covered?: { guardedSince: Date; reviewedUntil: Date } | null; stateFails?: boolean; stateComplete?: boolean } = {}) {
  const done: string[] = [];
  const asked: { structure?: [number, number]; state?: number } = {};
  let advancedTo: number | null = null;
  const coverage: ReviewCoverage = {
    read: async () => options.covered ?? null,
    begin: async () => { done.push("begin"); },
    advance: async (_guildId, until) => { done.push("advance"); advancedTo = until.getTime(); },
    forget: async () => { done.push("forget"); }
  };
  const missed = createMissedChangeReview({
    coverage,
    guard: { readSituation: async () => situation },
    guildLanguages: { runLoaded: async (_guildId, action) => action() },
    readyGuildIds: () => ["g1"],
    structure: async (_guildId, since, until) => { done.push("structure"); asked.structure = [since, until]; return true; },
    state: [async (_guildId, since) => {
      done.push("state");
      asked.state = since;
      if (options.stateFails) throw new Error("Discord indisponibil");
      return options.stateComplete ?? true;
    }],
    followUnguarded: async () => { done.push("follow"); return true; },
    retryUnfinished: [async () => { done.push("sanctions"); return true; }],
    forgetSanctions: async () => { done.push("forget-sanctions"); },
    logger: () => undefined
  });
  return { missed, done, asked, advancedTo: () => advancedTo };
}

const ON: Situation = { guardEnabled: true, raidConfirmed: false };

test("trecutul dinaintea protectiei nu este judecat", async () => {
  const run = review(ON);
  await run.missed.reviewAll();
  assert.deepEqual(run.done, ["sanctions", "begin"]);
});

test("cu protectia oprita se urmareste doar starea, iar sanctiunile ramase se uita", async () => {
  const run = review({ guardEnabled: false, raidConfirmed: false });
  await run.missed.reviewAll();
  assert.deepEqual(run.done, ["forget", "forget-sanctions", "follow"]);
});

test("in raid nu se judeca nimic, iar perioada verificata incepe din nou", async () => {
  const run = review({ guardEnabled: true, raidConfirmed: true }, { covered: { guardedSince: new Date(0), reviewedUntil: new Date(0) } });
  await run.missed.reviewAll();
  assert.deepEqual(run.done, ["sanctions", "begin"]);
});

test("setarile necitite lasa totul pentru ciclul urmator", async () => {
  const run = review({ ...ON, unavailable: true });
  await run.missed.reviewAll();
  assert.deepEqual(run.done, []);
});

test("perioada verificata inainteaza numai cand toate verificarile s-au terminat", async () => {
  const covered = { guardedSince: new Date(timeNow() - 3 * 60 * MINUTE), reviewedUntil: new Date(timeNow() - 60 * MINUTE) };
  for (const unfinished of [{ stateFails: true }, { stateComplete: false }]) {
    const run = review(ON, { covered, ...unfinished });
    await run.missed.reviewAll();
    assert.deepEqual(run.done, ["sanctions", "structure", "state"]);
  }
  const run = review(ON, { covered });
  await run.missed.reviewAll();
  assert.deepEqual(run.done, ["sanctions", "structure", "state", "advance"]);
  assert.equal(run.asked.state, covered.guardedSince.getTime());
  assert.equal(run.asked.structure?.[0], covered.reviewedUntil.getTime());
  const structureUntil = run.asked.structure?.[1] ?? 0;
  assert.ok(structureUntil <= timeNow() - MINUTE, "schimbarile proaspete raman ale verificarii obisnuite");
  assert.ok((run.advancedTo() ?? 0) < structureUntil, "o intrare din Audit Log care intarzie nu este sarita");
});

test("o oprire lunga este verificata cel mult 7 zile in urma", async () => {
  const run = review(ON, { covered: { guardedSince: new Date(0), reviewedUntil: new Date(0) } });
  await run.missed.reviewAll();
  assert.ok((run.asked.state ?? 0) >= timeNow() - 7 * DAY - MINUTE);
});

test("diferentele ramase se verifica una cate una", () => {
  const overwrites = (allowed: Record<string, string>) => ({ cache: new Map(Object.entries(allowed).map(([id, allow]) => [id, { id, type: 0, allow, deny: "0" }])) });
  const saved = captureSnapshot({ name: "reguli", parentId: "c1", permissionOverwrites: overwrites({ a: "16", b: "0" }) });
  const live = captureSnapshot({ name: "altul", parentId: "c1", permissionOverwrites: overwrites({ a: "32", b: "8" }) });

  const steps = missedChangeSteps(saved, live);
  assert.deepEqual(steps.map(({ about }) => about).sort(), ["permissions:a", "permissions:b", "rename"]);
  const rename = steps.find(({ about }) => about === "rename");
  assert.deepEqual(rename?.before, { ...live, name: "reguli" });

  const onlyA = steps.find(({ about }) => about === "permissions:a");
  assert.ok(onlyA);
  const accepted = withStepAccepted(saved, onlyA.before, live, ["permissions"]);
  assert.deepEqual(accepted.overwrites.map(({ id, allow }) => [id, allow]), [["a", "32"], ["b", "0"]]);
  assert.equal(accepted.name, "reguli", "redenumirea ramane de verificat");
});

test("autorul unei schimbari vechi se cauta pe toate paginile din Audit Log", async () => {
  const now = timeNow();
  const total = 1_230;
  const pages: unknown[] = [];
  const guild = {
    fetchAuditLogs: async (options: unknown) => {
      const { before } = recordOf(options);
      pages.push(before);
      const start = typeof before === "string" ? total - Number(before) + 1 : 0;
      return {
        entries: Array.from({ length: Math.max(0, Math.min(100, total - start)) }, (_, index) => {
          const id = total - start - index;
          return { id: String(id), executor: { id: `mod-${id}` }, target: { id: id === 5 ? "c1" : "alt" }, createdTimestamp: now - (total - id) * 1_000 };
        })
      };
    }
  };
  const search = { guild, types: [AuditLogEvent.ChannelUpdate], concerns: (entry: { targetId: string | null }) => entry.targetId === "c1", wait: async () => undefined };

  const found = await findMissedChangeAuthor(search, { since: now - DAY, settled: async () => new Set() });
  assert.deepEqual([found?.executorId, found?.settled], ["mod-5", false]);
  assert.deepEqual(pages.slice(0, 3), [undefined, "1131", "1031"]);
  assert.equal(pages.at(-1), "31", "citirea ajunge pana la inceputul perioadei, oricate pagini ar fi");
  assert.equal((await findMissedChangeAuthor(search, { since: now - DAY, settled: async () => new Set(["5"]) }))?.settled, true);
  assert.equal(await findMissedChangeAuthor(search, { since: now - 10 * MINUTE, settled: async () => new Set() }), null, "o schimbare dinaintea perioadei verificate nu are autor");
});

test("alerta spune cand a fost facuta schimbarea verificata tarziu", () => {
  assert.deepEqual(missedChangeNote(null), []);
  assert.match(itemAt(missedChangeNote(1_700_000_000_000), 0), /<t:1700000000:R>/);
});
