import test from "node:test";
import { listOf } from "../../shared/unknownValues.js";
import assert from "node:assert/strict";

import { sendEmbedBatch } from "../../features/notification-cycle/notificationBatchExecutor.js";
import type { OutboundSendMeta } from "../../features/notification-delivery/outboundChannel.js";
import { noneQueued } from "../outboundChannelTestKit.js";
import { itemAt } from "../itemAt.js";

type Entry = { id: string; embed: { title: string } };

function makeEntries(count: number): Entry[] {
  return Array.from({ length: count }, (_, index) => ({ id: `e${index}`, embed: { title: `Titlu ${index}` } }));
}

function makeHarness(sendImpl?: (call: number) => Promise<unknown>) {
  const sends: Array<{ payload: Record<string, unknown> }> = [];
  const queued: string[][] = [];
  const announced: unknown[] = [];
  const transientCalls: Array<{ failedIds: string[]; err: unknown }> = [];
  const channel = {
    id: "channel-1",
    alreadyQueued: noneQueued,
    send: async (payload: Record<string, unknown>, meta?: OutboundSendMeta) => {
      announced.push(meta?.announces);
      const call = sends.length;
      sends.push({ payload });
      if (sendImpl) return sendImpl(call);
      return { id: "msg" };
    }
  };
  const run = (batch: Entry[]) => sendEmbedBatch<Entry>({
    channel,
    batch,
    embedOf: entry => entry.embed,
    messageTemplate: null,
    roleId: "role-9",
    maxEmbedsPerMessage: 10,
    announcesOf: entry => [`anunt-${entry.id}`, "comun"],
    onQueued: async entries => { queued.push(entries.map(entry => entry.id)); },
    onFailure: (failed, err) => { transientCalls.push({ failedIds: failed.map(entry => entry.id), err }); }
  });
  return { run, sends, queued, announced, transientCalls };
}

test("sendEmbedBatch imparte pe chunk-uri de max N si pune content/mentiune doar pe primul mesaj", async () => {
  const harness = makeHarness();
  await harness.run(makeEntries(25));

  assert.equal(harness.sends.length, 3, "25 embed-uri la max 10 per mesaj = 3 trimiteri");
  assert.deepEqual(harness.sends.map(send => listOf(send.payload.embeds).length), [10, 10, 5]);
  assert.equal(itemAt(harness.sends, 0).payload.content, "<@&role-9>", "ping-ul de rol apare pe primul mesaj");
  assert.deepEqual(itemAt(harness.sends, 0).payload.allowedMentions, { roles: ["role-9"] });
  assert.equal(itemAt(harness.sends, 1).payload.content, undefined, "mesajele urmatoare nu repeta ping-ul");
  assert.deepEqual(listOf(itemAt(harness.sends, 0).payload.embeds)[0], { title: "Titlu 0" });
  assert.deepEqual(harness.queued.map(ids => ids.length), [10, 10, 5]);
  assert.deepEqual(harness.announced[2], ["anunt-e20", "comun", "anunt-e21", "anunt-e22", "anunt-e23", "anunt-e24"], "fiecare mesaj spune exact ce anunta");
  assert.deepEqual(harness.transientCalls, []);
});

test("sendEmbedBatch la esec tranzitoriu nu confirma mesajul esuat si nici pe cele ramase, cheama onFailure o data si se opreste", async () => {
  const harness = makeHarness(call => call === 1 ? Promise.reject(new Error("ECONNRESET")) : Promise.resolve({}));
  await harness.run(makeEntries(25));

  assert.equal(harness.sends.length, 2, "dupa esecul mesajului 2 nu se mai trimite mesajul 3");
  assert.deepEqual(harness.queued.map(ids => ids[0]), ["e0"], "doar primul mesaj a ajuns in coada");
  assert.equal(harness.transientCalls.length, 1);
  assert.deepEqual(itemAt(harness.transientCalls, 0).failedIds.slice(0, 2), ["e10", "e11"]);
  assert.equal(itemAt(harness.transientCalls, 0).failedIds.length, 15);
});
