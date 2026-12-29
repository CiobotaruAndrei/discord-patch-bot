import test from "node:test";
import assert from "node:assert/strict";
import { drainChannelLanes } from "../../features/notification-outbox/outboxChannelLanes.js";

interface LaneJob { id: string; channelId: string }

function queueOf(jobs: readonly LaneJob[]) {
  const pending = [...jobs];
  return async (busyChannelIds: readonly string[]): Promise<LaneJob | null> => {
    const index = pending.findIndex(job => !busyChannelIds.includes(job.channelId));
    return index === -1 ? null : pending.splice(index, 1)[0] ?? null;
  };
}

function deliveryProbe() {
  const active = new Map<string, number>();
  const order: string[] = [];
  let running = 0;
  let peak = 0;
  let overlapInChannel = false;
  return {
    order,
    peak: () => peak,
    overlapInChannel: () => overlapInChannel,
    process: async (job: LaneJob): Promise<"continue"> => {
      const inChannel = (active.get(job.channelId) ?? 0) + 1;
      active.set(job.channelId, inChannel);
      if (inChannel > 1) overlapInChannel = true;
      running += 1;
      peak = Math.max(peak, running);
      await new Promise<void>(resolve => setTimeout(resolve, 5));
      order.push(job.id);
      running -= 1;
      active.set(job.channelId, inChannel - 1);
      return "continue";
    }
  };
}

test("canale diferite se livreaza in paralel, iar un canal isi pastreaza ordinea", async () => {
  const jobs = ["a", "b", "c"].flatMap(channelId => [1, 2, 3].map(n => ({ id: `${channelId}${n}`, channelId })));
  const probe = deliveryProbe();
  const claimed = await drainChannelLanes({ limit: 50, concurrency: 3, claim: queueOf(jobs), process: probe.process });
  assert.equal(claimed, 9);
  assert.equal(probe.peak(), 3);
  assert.equal(probe.overlapInChannel(), false);
  for (const channelId of ["a", "b", "c"]) {
    assert.deepEqual(probe.order.filter(id => id.startsWith(channelId)), [1, 2, 3].map(n => `${channelId}${n}`));
  }
});

test("paralelismul si numarul de joburi nu trec de limitele cerute", async () => {
  const jobs = Array.from({ length: 20 }, (_, i) => ({ id: String(i), channelId: `c${i}` }));
  const probe = deliveryProbe();
  assert.equal(await drainChannelLanes({ limit: 7, concurrency: 2, claim: queueOf(jobs), process: probe.process }), 7);
  assert.equal(probe.peak(), 2);
  assert.equal(probe.order.length, 7);
});

test("un singur canal aglomerat e golit complet, chiar daca celelalte benzi nu au ce lua", async () => {
  const jobs = Array.from({ length: 6 }, (_, i) => ({ id: String(i), channelId: "unic" }));
  const probe = deliveryProbe();
  assert.equal(await drainChannelLanes({ limit: 50, concurrency: 4, claim: queueOf(jobs), process: probe.process }), 6);
  assert.deepEqual(probe.order, ["0", "1", "2", "3", "4", "5"]);
});

test("oprirea ceruta de un job lasa livrarile pornite sa se termine si nu mai revendica altele", async () => {
  const jobs = Array.from({ length: 10 }, (_, i) => ({ id: String(i), channelId: `c${i}` }));
  const finished: string[] = [];
  const claimed = await drainChannelLanes({
    limit: 50, concurrency: 2, claim: queueOf(jobs),
    process: async job => {
      if (job.id !== "0") await new Promise<void>(resolve => setTimeout(resolve, 10));
      finished.push(job.id);
      return job.id === "0" ? "stop" : "continue";
    }
  });
  assert.equal(claimed, 2);
  assert.deepEqual(finished, ["0", "1"]);
});

test("o eroare ajunge la apelant abia dupa ce livrarile pornite s-au incheiat", async () => {
  const jobs = Array.from({ length: 10 }, (_, i) => ({ id: String(i), channelId: `c${i}` }));
  const finished: string[] = [];
  await assert.rejects(drainChannelLanes({
    limit: 50, concurrency: 2, claim: queueOf(jobs),
    process: async job => {
      if (job.id === "0") throw new Error("mongo cazut");
      await new Promise<void>(resolve => setTimeout(resolve, 10));
      finished.push(job.id);
      return "continue";
    }
  }), /mongo cazut/);
  assert.deepEqual(finished, ["1"]);
});

test("pierderea lock-ului opreste revendicarile noi", async () => {
  const jobs = Array.from({ length: 5 }, (_, i) => ({ id: String(i), channelId: `c${i}` }));
  const probe = deliveryProbe();
  assert.equal(await drainChannelLanes({
    limit: 50, concurrency: 2, claim: queueOf(jobs), process: probe.process, shouldAbort: () => probe.order.length >= 1
  }), 2);
});
