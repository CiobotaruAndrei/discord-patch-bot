import test from "node:test";
import assert from "node:assert/strict";

import { runGuildNotificationCycle } from "../../features/notification-cycle/notificationCycle.js";
import type { OutboundChannel } from "../../features/notification-delivery/outboundChannel.js";
import { queueingChannel } from "../outboundChannelTestKit.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

type Cycle = Parameters<typeof runGuildNotificationCycle<string>>[1];

function harness(overrides: Partial<Cycle> = {}, refuse?: Error) {
  const sent: string[][] = [];
  const seen: string[] = [];
  const log: Array<{ level: string; context: string; message: string }> = [];
  const queued = new Set<string>();
  const channel: OutboundChannel = queueingChannel("chan-1", async payload => {
    if (refuse) throw refuse;
    sent.push((payload.embeds ?? []).map(embed => requiredText(embed.title)));
  }, queued);
  const run = (extra: Partial<Cycle> = {}) => runGuildNotificationCycle<string>({
    logger: (level, context, message) => { log.push({ level, context, message }); },
    transientErrorMessage: String,
    maxEmbedsPerMessage: 10
  }, {
    kind: "update",
    guildId: "g1",
    channel,
    limit: 5,
    candidates: ["a", "b"],
    describe: id => `update-ul ${id}`,
    announces: id => [`update:${id}`],
    canAnnounce: async id => !seen.includes(id),
    markSeen: async ids => { seen.push(...ids); },
    buildEmbed: id => ({ title: id }),
    ...overrides,
    ...extra
  });
  return { run, sent, seen, log, queued };
}

test("noutatile se marcheaza abia dupa ce mesajul a ajuns in coada", async () => {
  const cycle = harness();
  await cycle.run();
  assert.deepEqual(cycle.sent, [["a", "b"]]);
  assert.deepEqual([...cycle.queued], ["update:a", "update:b"], "mesajul din coada spune ce anunta");
  assert.deepEqual(cycle.seen, ["a", "b"]);
});

test("daca botul se opreste intre coada si marcaj, verificarea urmatoare doar completeaza marcajul", async () => {
  const cycle = harness();
  await cycle.run({ markSeen: async () => { throw new Error("bot oprit"); } });
  assert.deepEqual([cycle.sent.length, cycle.seen.length], [1, 0]);
  assert.match(itemAt(cycle.log, 0).message, /sunt in coada, dar marcajul lor nu s-a salvat/);
  await cycle.run();
  assert.equal(cycle.sent.length, 1, "niciun mesaj a doua oara");
  assert.deepEqual(cycle.seen, ["a", "b"]);
});

test("daca mesajul nu ajunge in coada, nimic nu se marcheaza, iar apelantul primeste candidatii lui si restul neatins", async () => {
  const failed: string[] = [];
  const untouched: string[] = [];
  const cycle = harness({
    limit: 2,
    candidates: ["a", "b", "c"],
    onSendFailure: candidates => { failed.push(...candidates); },
    persist: async outcome => { untouched.push(...outcome.untouched); }
  }, new Error("timeout"));
  await cycle.run();
  assert.deepEqual(cycle.seen, []);
  assert.deepEqual(failed, ["a", "b"]);
  assert.deepEqual(untouched, ["c"]);
});

test("doua articole cu acelasi anunt pleaca o singura data, iar unul nepregatit nu il blocheaza pe al doilea", async () => {
  const twins = { candidates: ["prima", "a doua"], announces: () => ["update:acelasi"] };
  const both = harness(twins);
  await both.run();
  assert.deepEqual(both.sent, [["prima"]]);
  const broken = harness({ ...twins, buildEmbed: id => { if (id === "prima") throw new Error("embed corupt"); return { title: id }; } });
  await broken.run();
  assert.deepEqual(broken.sent, [["a doua"]]);
  assert.deepEqual(broken.seen, ["a doua"]);
});

test("contextul de log vine din tipul notificarii, iar un candidat cu eroare nu ajunge in mesaj", async () => {
  const cycle = harness({ kind: "dlc", canAnnounce: async id => { if (id === "b") throw new Error("Mongo lent"); return true; } });
  await cycle.run();
  assert.deepEqual(cycle.sent, [["a"]]);
  assert.deepEqual(cycle.log.map(({ level, context, message }) => [level, context, message]), [["WARN", "CRON_DLC", "Nu am putut pregati update-ul b"]]);
});
