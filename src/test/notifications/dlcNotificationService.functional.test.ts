import test from "node:test";
import type { ConcurrentRunResult } from "../../shared/concurrencyPort.js";

import assert from "node:assert/strict";
import * as cheerio from "cheerio";

import { createDlcNotificationService } from "../../features/notifications/dlcNotificationService.js";
import type { DlcNotificationServiceDeps } from "../../features/notifications/dlcNotificationService.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { NotificationDiscordClient } from "../../features/notification-delivery/outboundChannel.js";
import type { FetchGameDlcsOutcome } from "../../features/dlc/dlcSourceService.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";

const GAMES: GameConfig[] = [
  { key: "cs2", name: "CS2", appId: "730" },
  { key: "dota", name: "Dota", appId: "570" }
];

const CLIENT: NotificationDiscordClient = { channels: { fetch: async () => undefined } };

interface SendCall { payload: Record<string, unknown>; }

function makeHarness(opts?: {
  claim?: (gameKey: string, dlcKey: string) => number;
  sendImpl?: () => Promise<unknown>;
  permanent?: (err: unknown) => boolean;
  dlcsByGame?: Record<string, FetchGameDlcsOutcome>;
  seenKeys?: string[];
  guild?: Record<string, unknown>;
}) {
  const guildWrites: unknown[] = [];
  const sends: SendCall[] = [];
  const claims: string[] = [];
  const rollbacks: string[] = [];
  const seeded: Array<{ guildId: string; entries: Array<{ gameKey: string; dlcKey: string }> }> = [];
  const disabled: string[] = [];
  const fetched: Array<{ appId: string; currency: string }> = [];

  const channel = {
    id: "chan1",
    send: async (payload: Record<string, unknown>) => {
      if (opts?.sendImpl) return opts.sendImpl();
      sends.push({ payload });
      return undefined;
    }
  };

  const outcomes: Record<string, FetchGameDlcsOutcome> = opts?.dlcsByGame ?? {
    "730": { status: "ok", dlcs: [{ dlcKey: "111", name: "Prime", price: "$1" }] },
    "570": { status: "ok", dlcs: [{ dlcKey: "222", name: "Pass", price: "$2" }] }
  };

  const deps: DlcNotificationServiceDeps = {
    GuildModel: {
      find: () => ({ lean: async () => [{ _id: "g1", dlcChannelId: "chan1", ...opts?.guild }] }),
      updateOne: async (_filter, update: Record<string, unknown>) => { guildWrites.push(update.$set); return { matchedCount: 1 }; }
    },
    logger: () => undefined,
    runConcurrent: async (items, _c, fn, o) => {
      let processed = 0;
      const errors: ConcurrentRunResult<typeof items[number]>["errors"] = [];
      for (const [index, item] of items.entries()) {
        try { await fn(item, index); processed++; } catch (err) { errors.push({ index, item, error: err }); o?.errorLogger?.(item, err); }
      }
      return { processed, errors };
    },
    resolveOutboundChannel: async () => ({ abort: false, channel }),
    claimSeenDlc: async (_g, _c, gameKey, dlcKey): Promise<WriteCounts> => {
      claims.push(`${gameKey}:${dlcKey}`);
      return { matchedCount: opts?.claim ? opts.claim(gameKey, dlcKey) : 1 };
    },
    rollbackSeenDlc: async (_g, gameKey, dlcKey): Promise<WriteCounts> => {
      rollbacks.push(`${gameKey}:${dlcKey}`);
      return { matchedCount: 1 };
    },
    loadSeenDlcs: async () => (opts?.seenKeys ?? ["cs2:vechi"]).map(key => {
      const [gameKey, dlcKey] = key.split(":");
      return { gameKey, dlcKey };
    }),
    seedSeenDlcs: async (guildId, entries) => { seeded.push({ guildId, entries }); },
    disableDlcForChannelError: async (guildId): Promise<WriteCounts> => { disabled.push(guildId); return { matchedCount: 1 }; },
    isPermanentDiscordError: opts?.permanent ?? (() => false),
    transientErrorMessage: (err) => String(recordOf(err).message ?? err),
    fetchGameDlcs: async (_deps, appId, currency) => {
      fetched.push({ appId: String(appId), currency: String(currency) });
      return outcomes[String(appId)] ?? { status: "unavailable" };
    },
    fetchSteamPriceDetails: async () => null,
    dlcSource: { httpReq: async () => ({ data: "" }), safeCheerioLoad: (html: unknown) => cheerio.load(String(html)), logger: () => undefined },
    sleepIfPositive: async () => undefined,
    DEFAULT_CURRENCY: "ro",
    MAX_DLCS_PER_CYCLE: 10,
    DLC_FETCH_CONCURRENCY: 2,
    DISCORD_SEND_DELAY_MS: 0,
    GUILD_PROCESS_CONCURRENCY: 2
  };

  return { deps, sends, claims, rollbacks, seeded, disabled, fetched, channel, guildWrites };
}

test("checkForDlcs: preia DLC per joc cu moneda implicita si trimite embed-uri pentru DLC-urile noi (audit, #12)", async () => {
  const h = makeHarness();
  const service = createDlcNotificationService(h.deps);
  await service.checkForDlcs(CLIENT, GAMES);
  assert.deepEqual(h.fetched, [{ appId: "730", currency: "ro" }, { appId: "570", currency: "ro" }]);
  assert.deepEqual(h.claims.sort(), ["cs2:111", "dota:222"]);
  assert.equal(h.sends.length, 1);
  assert.equal((listOf(h.sends[0].payload.embeds)).length, 2);
});

test("checkForDlcs: un server abonat fara linie de start o primeste in liniste, fara DLC-urile vechi", async () => {
  const h = makeHarness({ seenKeys: [] });
  await createDlcNotificationService(h.deps).checkForDlcs(CLIENT, GAMES);
  assert.equal(h.sends.length, 0);
  assert.equal(h.claims.length, 0);
  assert.equal(h.seeded.length, 1);
  assert.equal(h.seeded[0].entries.length, 2);
});

test("checkForDlcs: linia de start lasa deoparte jocul fara raspuns, ca DLC-urile lui vechi sa nu para noi mai tarziu", async () => {
  const h = makeHarness({ seenKeys: [], dlcsByGame: {
    "730": { status: "unavailable" },
    "570": { status: "ok", dlcs: [{ dlcKey: "222", name: "Pass", price: "$2" }] }
  } });
  await createDlcNotificationService(h.deps).checkForDlcs(CLIENT, GAMES);
  assert.equal(h.sends.length, 0);
  assert.deepEqual(h.seeded, [{ guildId: "g1", entries: [{ gameKey: "dota", dlcKey: "222" }] }]);
  assert.deepEqual(h.guildWrites, [{ dlcBaselineSeeded: true, dlcBaselinedGames: ["dota"] }]);
});

test("checkForDlcs: DLC-urile deja vazute (claim 0) nu sunt trimise (audit, #12)", async () => {
  const h = makeHarness({ claim: () => 0 });
  const service = createDlcNotificationService(h.deps);
  await service.checkForDlcs(CLIENT, GAMES);
  assert.equal(h.sends.length, 0);
});

test("checkForDlcs: esec permanent Discord la trimitere dezactiveaza canalul DLC (audit, #12)", async () => {
  const h = makeHarness({
    sendImpl: async () => { throw { code: 50001, message: "Missing Access" }; },
    permanent: (err) => recordOf(err).code === 50001
  });
  const service = createDlcNotificationService(h.deps);
  await service.checkForDlcs(CLIENT, GAMES);
  assert.deepEqual(h.disabled, ["g1"]);
});

test("checkForDlcs: esec tranzitoriu la trimitere face rollback la revendicari pentru re-incercare (audit, #12)", async () => {
  const h = makeHarness({
    sendImpl: async () => { throw { message: "timeout" }; },
    permanent: () => false
  });
  const service = createDlcNotificationService(h.deps);
  await service.checkForDlcs(CLIENT, GAMES);
  assert.equal(h.disabled.length, 0);
  assert.deepEqual(h.rollbacks.sort(), ["cs2:111", "dota:222"]);
});

test("seedBaselineDlc: marcheaza tot catalogul curent ca vazut fara sa trimita notificari (audit, #12)", async () => {
  const h = makeHarness();
  const service = createDlcNotificationService(h.deps);
  await service.seedBaselineDlc("g1", GAMES);
  assert.equal(h.sends.length, 0);
  assert.equal(h.seeded.length, 1);
  assert.deepEqual(h.seeded[0].entries.sort((a, b) => a.gameKey.localeCompare(b.gameKey)), [
    { gameKey: "cs2", dlcKey: "111" },
    { gameKey: "dota", dlcKey: "222" }
  ]);
});

test("checkForDlcs: sursa DLC indisponibila pentru un joc => acel joc e sarit, restul continua (audit, #12)", async () => {
  const h = makeHarness({
    dlcsByGame: {
      "730": { status: "age-gate" },
      "570": { status: "ok", dlcs: [{ dlcKey: "222", name: "Pass", price: "$2" }] }
    }
  });
  const service = createDlcNotificationService(h.deps);
  await service.checkForDlcs(CLIENT, GAMES);
  assert.deepEqual(h.claims, ["dota:222"]);
  assert.equal(h.sends.length, 1);
});

test("seedBaselineDlc: un joc fara raspuns nu blocheaza pornirea, iar DLC-urile lui vechi intra in liniste mai tarziu", async () => {
  const h = makeHarness({
    dlcsByGame: {
      "730": { status: "unavailable" },
      "570": { status: "ok", dlcs: [{ dlcKey: "222", name: "Pass", price: "$2" }] }
    }
  });
  const service = createDlcNotificationService(h.deps);
  assert.deepEqual(await service.seedBaselineDlc("g1", GAMES), [GAMES[0].name]);
  assert.deepEqual(h.seeded, [{ guildId: "g1", entries: [{ gameKey: "dota", dlcKey: "222" }] }]);
  assert.deepEqual(h.guildWrites, [{ dlcBaselineSeeded: true, dlcBaselinedGames: ["dota"] }]);

  const later = makeHarness({ guild: { dlcBaselineSeeded: true, dlcBaselinedGames: ["dota"] }, seenKeys: ["dota:222"] });
  await createDlcNotificationService(later.deps).checkForDlcs(CLIENT, GAMES);
  assert.equal(later.sends.length, 0);
  assert.deepEqual(later.seeded, [{ guildId: "g1", entries: [{ gameKey: "cs2", dlcKey: "111" }] }]);
});

test("seedBaselineDlc: fara niciun raspuns de la Steam pornirea esueaza si nu salveaza nimic", async () => {
  const h = makeHarness({ dlcsByGame: { "730": { status: "unavailable" }, "570": { status: "age-gate" } } });
  await assert.rejects(() => createDlcNotificationService(h.deps).seedBaselineDlc("g1", GAMES), /nicio sursa nu a raspuns/);
  assert.deepEqual([h.seeded, h.guildWrites], [[], []]);
});

test("checkForDlcs converteste moneda implicita in cod de tara Steam pentru fetch (audit, #2)", async () => {
  const h = makeHarness();
  h.deps.DEFAULT_CURRENCY = "EUR";
  const service = createDlcNotificationService(h.deps);
  await service.checkForDlcs(CLIENT, GAMES);
  assert.deepEqual(h.fetched.map(f => f.currency), ["de", "de"], "EUR -> de (cod de tara), nu 'EUR' in cc=");
});

test("processGuildDlcs filtreaza DLC-urile dupa enabledGames ale serverului", async () => {
  const h = makeHarness({ seenKeys: ["cs2:000"] });
  const service = createDlcNotificationService(h.deps);
  const dlcsByGame = new Map([
    ["cs2", [{ dlcKey: "111", name: "Prime", price: "$15" }]],
    ["dota", [{ dlcKey: "222", name: "Pass", price: "$2" }]]
  ]);
  await service.processGuildDlcs(CLIENT, { _id: "g1", dlcChannelId: "chan1", enabledGames: ["dota"] }, GAMES, dlcsByGame);
  assert.deepEqual(h.claims, ["dota:222"]);
});

test("checkForDlcs: un joc adaugat dupa /start dlc isi primeste linia de start in liniste, celelalte notifica normal", async () => {
  const h = makeHarness({ guild: { dlcBaselineSeeded: true, dlcBaselinedGames: ["cs2", "scos-din-lista"] } });
  await createDlcNotificationService(h.deps).checkForDlcs(CLIENT, GAMES);
  assert.deepEqual(h.claims, ["cs2:111"]);
  assert.deepEqual(h.seeded, [{ guildId: "g1", entries: [{ gameKey: "dota", dlcKey: "222" }] }]);
  assert.deepEqual(h.guildWrites, [{ dlcBaselinedGames: ["cs2", "dota"] }]);
});

test("checkForDlcs: jocul nou ramane fara notificari pana cand sursa lui raspunde", async () => {
  const h = makeHarness({
    guild: { dlcBaselineSeeded: true, dlcBaselinedGames: ["cs2"] },
    dlcsByGame: { "730": { status: "ok", dlcs: [] }, "570": { status: "unavailable" } }
  });
  await createDlcNotificationService(h.deps).checkForDlcs(CLIENT, GAMES);
  assert.deepEqual([h.claims, h.seeded, h.guildWrites], [[], [], []]);
});

test("checkForDlcs: un joc fara DLC-uri confirmat de sursa isi anunta primul DLC", async () => {
  const guild: Record<string, unknown> = { dlcBaselineSeeded: true, dlcBaselinedGames: ["cs2"] };
  const dlcsByGame: Record<string, FetchGameDlcsOutcome> = { "730": { status: "ok", dlcs: [] }, "570": { status: "ok", dlcs: [] } };
  const h = makeHarness({ guild, dlcsByGame });
  const service = createDlcNotificationService(h.deps);
  await service.checkForDlcs(CLIENT, GAMES);
  assert.deepEqual(h.guildWrites, [{ dlcBaselinedGames: ["cs2", "dota"] }]);
  guild.dlcBaselinedGames = ["cs2", "dota"];
  const next = makeHarness({ guild, dlcsByGame: { ...dlcsByGame, "570": { status: "ok", dlcs: [{ dlcKey: "1", name: "Primul", price: "$1" }] } } });
  await createDlcNotificationService(next.deps).checkForDlcs(CLIENT, GAMES);
  assert.deepEqual(next.claims, ["dota:1"]);
});

test("checkForDlcs: DLC-urile deja vazute nu mai sunt revendicate si nu ocupa limita de candidati", async () => {
  const many = Array.from({ length: 1200 }, (_, index) => ({ dlcKey: String(index), name: `DLC ${index}`, price: "$1" }));
  const h = makeHarness({
    dlcsByGame: { "730": { status: "ok", dlcs: [...many, { dlcKey: "nou", name: "Nou", price: "$1" }] }, "570": { status: "ok", dlcs: [] } },
    seenKeys: many.map(dlc => `cs2:${dlc.dlcKey}`)
  });
  await createDlcNotificationService(h.deps).checkForDlcs(CLIENT, GAMES);
  assert.deepEqual(h.claims, ["cs2:nou"]);
});

test("notificarile DLC arata pretul in valuta serverului si pastreaza pretul implicit cand Steam nu raspunde", async () => {
  const asked: string[] = [];
  const h = makeHarness({ guild: { currency: "USD" } });
  const service = createDlcNotificationService({
    ...h.deps,
    fetchSteamPriceDetails: async (appId, currency) => {
      asked.push(`${appId}:${currency}`);
      if (appId === "222") throw new Error("HTTP 429");
      return { price_overview: { initial: 1000, final: 500, discount_percent: 50, final_formatted: "$5.00" } };
    }
  });
  await service.checkForDlcs(CLIENT, GAMES);
  const descriptions = listOf(h.sends[0].payload.embeds).map(embed => String(recordOf(embed).description));
  assert.deepEqual(asked, ["111:USD", "222:USD"]);
  assert.match(descriptions[0], /Pret: \$5\.00 \(-50%\)/);
  assert.match(descriptions[1], /Pret: \$2$/);
});
