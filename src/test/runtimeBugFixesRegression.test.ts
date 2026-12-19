import test from "node:test";
import assert from "node:assert/strict";

import { isPrivateIPv6, isBlockedIpAddress, assertSafeExternalUrl } from "../infra/http/ssrfGuard.js";
import { nextSanctionStep, participantSettled } from "../features/command-security/anti-raid/antiRaidIncidentTypes.js";
import { decodeUpdateFetchSnapshot } from "../sources/fetchSnapshotDecoding.js";
import { createLockHeartbeat } from "../app/scheduler/lockHeartbeat.js";
import { buildSetUpdatePlan } from "../features/command-handlers/setUpdatePlan.js";
import {
  YOUTUBE_FUTURE_SKEW_MS,
  isFutureYouTubeVideo,
  isRecentYouTubeVideo
} from "../features/youtube/youtubeDeliveryPolicy.js";
import { createOutboxStateMachine } from "../features/notifications/outboxStateMachine.js";

test("isPrivateIPv6 blocheaza forme necanonice, compatibile IPv4 si NAT64 si nu confunda prefixe cu ::", () => {
  assert.equal(isPrivateIPv6("0:0:0:0:0:ffff:127.0.0.1"), true);
  assert.equal(isPrivateIPv6("0000::1"), true);
  assert.equal(isPrivateIPv6("::0"), true);
  assert.equal(isPrivateIPv6("::127.0.0.1"), true);
  assert.equal(isPrivateIPv6("::7f00:1"), true);
  assert.equal(isPrivateIPv6("64:ff9b::127.0.0.1"), true);
  assert.equal(isPrivateIPv6("64:ff9b::7f00:1"), true);
  assert.equal(isPrivateIPv6("2001:0db8::1"), true);
  assert.equal(isPrivateIPv6("fe80::1%eth0"), true);
  assert.equal(isPrivateIPv6("::ffff:8.8.8.8"), false);
  assert.equal(isPrivateIPv6("2606:4700:4700::1111"), false);
  assert.equal(isBlockedIpAddress("0:0:0:0:0:ffff:10.0.0.1"), true);
  assert.throws(() => assertSafeExternalUrl("http://[::7f00:1]/"));
  assert.throws(() => assertSafeExternalUrl("http://[64:ff9b::127.0.0.1]/"));
});

test("nextSanctionStep pentru boti opreste reincercarile dupa un ban esuat", () => {
  assert.equal(nextSanctionStep({ bot: true, appliedSteps: [], failedSteps: [] }), "ban");
  assert.equal(nextSanctionStep({ bot: true, appliedSteps: ["ban"], failedSteps: [] }), null);
  assert.equal(nextSanctionStep({ bot: true, appliedSteps: [], failedSteps: ["ban"] }), null);
  assert.equal(participantSettled({ bot: true, appliedSteps: [], failedSteps: ["ban"] }), true);
});

test("decodeUpdateFetchSnapshot accepta intrari valide cu latest: undefined", () => {
  const decoded = decodeUpdateFetchSnapshot({
    game: { key: "cs2", name: "Counter-Strike 2" },
    latest: undefined,
    error: null
  });
  assert.deepEqual(decoded, {
    game: { key: "cs2", name: "Counter-Strike 2" },
    latest: null,
    error: null
  });
  const invalidLatest = decodeUpdateFetchSnapshot({
    game: { key: "cs2", name: "Counter-Strike 2" },
    latest: { bad: true },
    error: null
  });
  assert.equal(invalidLatest, null);
});

test("createLockHeartbeat ignora raspunsurile sau erorile tardive ale unui token oprit", async () => {
  let lostCount = 0;
  let resolveFirst: ((value: boolean) => void) | undefined;
  let rejectSecond: ((reason: Error) => void) | undefined;
  let call = 0;

  const heartbeat = createLockHeartbeat({
    lockName: "cron_main",
    lockTtlMs: 5000,
    heartbeatIntervalMs: 5,
    isShuttingDown: () => false,
    logger: () => undefined,
    logContext: "TEST",
    errorMessage: err => (err instanceof Error ? err.message : String(err)),
    onLost: () => { lostCount += 1; },
    abortAtConsecutiveErrors: 1,
    renewDbLock: () => {
      call += 1;
      if (call === 1) {
        return new Promise<boolean>(resolve => { resolveFirst = resolve; });
      }
      if (call === 2) {
        return new Promise<boolean>((_resolve, reject) => { rejectSecond = reject; });
      }
      return Promise.resolve(true);
    }
  });

  heartbeat.start("token-1");
  await new Promise<void>(resolve => setTimeout(resolve, 15));
  heartbeat.stop();
  heartbeat.start("token-2");
  resolveFirst?.(false);
  await new Promise<void>(resolve => setTimeout(resolve, 15));
  assert.equal(lostCount, 0);

  heartbeat.stop();
  heartbeat.start("token-3");
  rejectSecond?.(new Error("late failure"));
  await new Promise<void>(resolve => setTimeout(resolve, 15));
  heartbeat.stop();
  assert.equal(lostCount, 0);
});

test("buildSetUpdatePlan respinge cheile din prototip la currency si trateaza stores cu virgule ca reset", () => {
  const planProto = buildSetUpdatePlan(
    "currency",
    { options: { getString: () => "toString", getInteger: () => null } },
    { EUR: {}, USD: {} }
  );
  assert.ok(planProto.earlyReply);

  const planCommas = buildSetUpdatePlan(
    "stores",
    { options: { getString: () => " , , ", getInteger: () => null } },
    { EUR: {} }
  );
  assert.deepEqual(planCommas.updateDoc.enabledStores, []);
  assert.equal(planCommas.confirmMsg, "OK: Filtru store-uri resetat (toate active).");
});

test("politica YouTube tolereaza skew mic de ceas si marcheaza clipurile viitoare separat", () => {
  const now = new Date("2026-12-18T12:00:00.000Z");
  const slightFuture = {
    videoId: "v1",
    channelId: "c1",
    channelName: "Test Channel",
    title: "Test",
    link: "https://www.youtube.com/watch?v=v1",
    publishedAt: new Date(now.getTime() + YOUTUBE_FUTURE_SKEW_MS - 1000).toISOString(),
    updatedAt: now.toISOString(),
    thumbnail: ""
  };
  const farFuture = {
    ...slightFuture,
    videoId: "v2",
    publishedAt: new Date(now.getTime() + YOUTUBE_FUTURE_SKEW_MS + 60_000).toISOString()
  };

  assert.equal(isFutureYouTubeVideo(slightFuture, now), false);
  assert.equal(isRecentYouTubeVideo(slightFuture, now), true);
  assert.equal(isFutureYouTubeVideo(farFuture, now), true);
  assert.equal(isRecentYouTubeVideo(farFuture, now), false);
});

test("outboxStateMachine face retry fail-closed cand verificarea alreadySent esueaza", async () => {
  const machine = createOutboxStateMachine({
    alreadySent: async () => { throw new Error("mongo read error"); },
    maxAgeMs: 60_000,
    now: () => new Date("2026-12-18T12:00:00.000Z"),
    logger: () => undefined
  });
  const verdict = await machine.validateClaimedJob({
    _id: "job-1",
    guildId: "g1",
    channelId: "c1",
    kind: "update",
    payload: { content: "hi" },
    attempts: 1,
    deliveries: 1,
    dedupeKey: "k1",
    createdAt: new Date("2026-12-18T11:59:50.000Z")
  });
  assert.deepEqual(verdict, { step: "retry", reason: "dedupe-check-failed" });
});
