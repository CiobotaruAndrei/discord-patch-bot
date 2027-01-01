import test from "node:test";
import assert from "node:assert/strict";

import { createFutureReleaseNotificationService } from "../../features/future-release/futureReleaseNotificationService.js";
import { notificationKindForContext } from "../../shared/notificationKinds.js";
import type { FutureReleaseGameEntry } from "../../features/guild-config/gameListSettingsTypes.js";
import { noneQueued } from "../outboundChannelTestKit.js";
import { itemAt } from "../itemAt.js";

const NOW = new Date("2026-07-18T00:00:00.000Z");

function harness(entry: FutureReleaseGameEntry, initializing = false, stillDeliverable: () => boolean = () => true, failedWrites = 0) {
  let failuresLeft = failedWrites;
  const sends: Array<{ payload: Record<string, unknown>; context: string; itemKey?: string | undefined }> = [];
  const checks: Array<Record<string, unknown>> = [];
  const writes: Array<{ filter: Record<string, unknown>; update: Record<string, unknown> | Array<Record<string, unknown>> }> = [];
  const guild = {
    _id: "guild-1",
    futureReleaseChannelId: "channel-1",
    futureReleaseActivationId: "activation-1",
    futureReleaseInitializing: initializing,
    futureReleaseGames: [entry],
    currency: "EUR"
  };
  const GuildModel = {
    exists: async (filter: Record<string, unknown>) => {
      checks.push(filter);
      return stillDeliverable() ? { _id: "guild-1" } : null;
    },
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown> | Array<Record<string, unknown>>) => {
      if (failuresLeft-- > 0) throw new Error("baza de date a cazut");
      writes.push({ filter, update });
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
  const service = createFutureReleaseNotificationService({
    adminAlert: async () => undefined,
    GuildModel,
    listSubscribedGuilds: async () => [guild],
    logger: () => undefined,
    resolveOutboundChannel: async ({ context }) => ({
      abort: false,
      channel: {
        id: "channel-1",
        alreadyQueued: noneQueued,
        send: async (payload: Record<string, unknown>, meta?: { itemKey?: string | undefined }) => {
          sends.push({ payload, context, itemKey: meta?.itemKey });
        }
      }
    }),
    findSteamGame: async () => ({ id: "10", name: "Silksong" }),
    fetchSteamPriceDetails: async () => ({
      name: "Silksong",
      release_date: { coming_soon: true, date: "August 7, 2026" },
      price_overview: { initial: 4000, final: 4000, discount_percent: 0, final_formatted: "39,99 EUR" }
    }),
    DEFAULT_CURRENCY: "EUR",
    withMongoRetry: fn => fn().catch(fn),
    now: () => NOW
  });
  return { service, sends, writes, checks, guild };
}

test("future-release initializeaza baseline-ul fara notificari si inchide activarea curenta", async () => {
  const { service, sends, writes } = harness({
    gameName: "silksong",
    addedBy: "admin",
    addedAt: NOW,
    baselineDone: false
  }, true);
  await service.checkForFutureReleases({ user: { id: "bot" }, channels: { fetch: async () => null } }, []);
  assert.equal(sends.length, 0);
  assert.equal(writes.length, 2);
  assert.equal(itemAt(writes, 0).filter.futureReleaseActivationId, "activation-1");
  assert.equal(itemAt(writes, 1).filter.futureReleaseInitializing, true);
});

test("future-release publica pragul si preorder-ul prin canalul outbox si persista starea", async () => {
  const { service, sends, writes } = harness({
    gameName: "silksong",
    addedBy: "admin",
    addedAt: NOW,
    baselineDone: true,
    notifiedThresholdDays: [],
    preorderSeen: false,
    observedPreorderPrice: null
  });
  await service.checkForFutureReleases({ user: { id: "bot" }, channels: { fetch: async () => null } }, []);
  assert.equal(sends.length, 2);
  assert.deepEqual(sends.map(sent => notificationKindForContext(sent.context)), ["future-release", "future-release"], "din context deduce coada tipul jobului");
  assert.match(JSON.stringify(itemAt(sends, 0).payload), /lansare in 20 de zile/);
  assert.match(JSON.stringify(itemAt(sends, 1).payload), /precomanda/);
  assert.equal(writes.length, 1);
  assert.equal(itemAt(writes, 0).filter.futureReleaseActivationId, "activation-1");
});

test("future-release nu finalizeaza initializarea cand sursa live nu raspunde", async () => {
  const { writes } = harness({
    gameName: "silksong",
    addedBy: "admin",
    addedAt: NOW,
    sourceAppId: "10",
    baselineDone: false
  }, true);
  const failing = createFutureReleaseNotificationService({
    adminAlert: async () => undefined,
    GuildModel: {
      exists: async () => ({ _id: "guild-1" }),
      updateOne: async () => {
        writes.push({ filter: {}, update: {} });
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    listSubscribedGuilds: async () => [{
      _id: "guild-1",
      futureReleaseChannelId: "channel-1",
      futureReleaseActivationId: "activation-1",
      futureReleaseInitializing: true,
      futureReleaseGames: [{ gameName: "silksong", addedBy: "admin", addedAt: NOW, sourceAppId: "10", baselineDone: false }]
    }],
    logger: () => undefined,
    resolveOutboundChannel: async () => ({ abort: false, channel: { id: "channel-1", alreadyQueued: noneQueued, send: async () => undefined } }),
    findSteamGame: async () => null,
    fetchSteamPriceDetails: async () => null,
    DEFAULT_CURRENCY: "EUR",
    withMongoRetry: fn => fn(),
    now: () => NOW
  });
  await failing.checkForFutureReleases({ user: { id: "bot" }, channels: { fetch: async () => null } }, []);
  assert.equal(writes.length, 0);
});

const READY_ENTRY: FutureReleaseGameEntry = {
  gameName: "silksong", addedBy: "admin", addedAt: NOW, baselineDone: true,
  notifiedThresholdDays: [], preorderSeen: false, observedPreorderPrice: null
};

test("abonarea e verificata din nou inainte de fiecare mesaj", async () => {
  const { service, sends, checks } = harness(READY_ENTRY);
  await service.checkForFutureReleases({ user: { id: "bot" }, channels: { fetch: async () => null } }, []);
  assert.equal(sends.length, 2);
  assert.equal(checks.length, 2);
  assert.deepEqual(checks[0], {
    _id: "guild-1",
    futureReleaseSubscribed: true,
    futureReleaseActivationId: "activation-1",
    futureReleaseChannelId: "channel-1",
    "futureReleaseGames.gameName": "silksong"
  });
});

test("oprirea data in timpul ciclului opreste livrarea, iar starea nu avanseaza", async () => {
  const { service, sends, writes } = harness(READY_ENTRY, false, () => false);
  await service.checkForFutureReleases({ user: { id: "bot" }, channels: { fetch: async () => null } }, []);
  assert.equal(sends.length, 0);
  assert.equal(writes.length, 0, "pragul nelivrat nu e marcat ca trimis");
});

test("data exacta scrisa de admin ramane valabila cat timp Steam nu anunta ziua", async () => {
  const observe = async (date: string, entry: Partial<FutureReleaseGameEntry>) => {
    const observed = await createFutureReleaseNotificationService({
      adminAlert: async () => undefined,
      GuildModel: { exists: async () => null, updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }) },
      listSubscribedGuilds: async () => [],
      logger: () => undefined,
      resolveOutboundChannel: async () => ({ abort: false, channel: { id: "channel-1", alreadyQueued: noneQueued, send: async () => undefined } }),
      findSteamGame: async () => null,
      fetchSteamPriceDetails: async () => ({ name: "Silksong", release_date: { coming_soon: true, date } }),
      DEFAULT_CURRENCY: "EUR",
      withMongoRetry: fn => fn()
    }).fetchObservation({ ...READY_ENTRY, sourceAppId: "10", ...entry }, [], "EUR", NOW);
    return observed?.observation.releaseDate;
  };
  assert.equal(await observe("Coming soon", { manualReleaseDate: "15.08.2026" }), "15.08.2026");
  assert.equal(await observe("Aug 20, 2026", { manualReleaseDate: "15.08.2026" }), "Aug 20, 2026");
  assert.equal(await observe("Q4 2027", { releaseDate: "Aug 20, 2026" }), "Q4 2027");
});

test("o cadere scurta a bazei de date dupa trimitere nu lasa alerta de lansare nesalvata", async () => {
  const { service, sends, writes } = harness({ ...READY_ENTRY, baselineDone: true }, false, () => true, 1);
  await service.checkForFutureReleases({ user: { id: "bot" }, channels: { fetch: async () => null } }, []);
  assert.ok(sends.length > 0);
  assert.equal(writes.length, 1);
});

test("alerta de lansare nesalvata se cere din nou cu aceeasi cheie, iar una noua dupa salvare are alta cheie", async () => {
  const keysFor = async (entry: Partial<FutureReleaseGameEntry>, failedWrites = 0): Promise<Array<string | undefined>> => {
    const { service, sends } = harness({ ...READY_ENTRY, baselineDone: true, ...entry }, false, () => true, failedWrites);
    const client = { user: { id: "bot" }, channels: { fetch: async () => null } };
    await service.checkForFutureReleases(client, []);
    await service.checkForFutureReleases(client, []);
    return sends.map(sent => sent.itemKey);
  };
  const [first, second, ...again] = await keysFor({ stateRevision: 3 }, 2);
  assert.ok(first && second && first !== second);
  assert.deepEqual(again, [first, second], "coada recunoaste mesajul deja pus sau trimis");
  assert.notEqual((await keysFor({ stateRevision: 4 }))[0], first);
});
