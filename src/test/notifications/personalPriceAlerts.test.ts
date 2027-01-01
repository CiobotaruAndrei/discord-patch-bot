import test from "node:test";
import assert from "node:assert/strict";

import { dealActionRow, dealActionRows, readPriceWatch } from "../../features/personal-alerts/dealActionRow.js";
import { createPersonalPriceAlertRepository } from "../../features/personal-alerts/personalPriceAlertRepository.js";
import { createPersonalPriceAlertRuntime } from "../../features/personal-alerts/personalPriceAlertRuntime.js";
import { inLanguage } from "../../shared/language/botLanguage.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import { createPersonalAlertRecipient } from "../../features/personal-alerts/personalAlertRecipient.js";
import { createOutboxServices } from "../../features/notification-outbox/outboxRuntimeFactory.js";
import { makeStore } from "../deliverableOutboxStore.js";
import { createDeadLetterCollection } from "../notificationServiceTestKit.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import { personalPriceAlertStore } from "../personalPriceAlertStore.js";
import { valueAt } from "../recordedValuePath.js";
import { itemAt } from "../itemAt.js";
import { describeValue, textFrom } from "../../shared/plainValues.js";
import { requiredText } from "../requiredValues.js";

const PORTAL: DealInfo = { id: "d1", title: "Portal", store: "Steam", appId: "400", salePrice: "1.99", normalPrice: "9.99", currency: "EUR", link: "https://store.steampowered.com/app/400" };

function watchIdOf(deal: DealInfo): string {
  return textFrom(valueAt(dealActionRow(deal, "EUR"), "components", 0, "custom_id"));
}

async function runtimeWith(options: { feed?: DealInfo[]; steam?: DealInfo[]; feedFails?: boolean; finishFailures?: number; send?: (userId: string) => Promise<unknown> } = {}) {
  const store = personalPriceAlertStore();
  const { deleteOne } = store;
  let failuresLeft = options.finishFailures ?? 0;
  store.deleteOne = async filter => {
    if (failuresLeft-- > 0) throw new Error("baza de date a cazut");
    return deleteOne(filter);
  };
  const alerts = createPersonalPriceAlertRepository(store);
  const sent: Array<{ userId: string; payload: unknown }> = [];
  const steamRequests: string[][] = [];
  const logs: string[] = [];
  const queue = makeStore();
  const withMongoRetry = <T>(fn: () => Promise<T>): Promise<T> => fn().catch(fn);
  const logger = (_level: string, _context: string, message: string): void => { logs.push(message); };
  const outbox = createOutboxServices({
    env: testRuntimeEnv({
      NOTIFICATION_OUTBOX_DRAIN_LIMIT: 50, NOTIFICATION_OUTBOX_CHANNEL_CONCURRENCY: 1, NOTIFICATION_OUTBOX_MAX_AGE_MS: 0,
      DISCORD_SEND_RATE_CAPACITY: 50, DISCORD_SEND_RATE_PER_SEC: 50, DISCORD_SEND_RATE_MAX_WAIT_MS: 5000
    }),
    GuildModel: { countDocuments: async () => { throw new Error("o alerta personala nu tine de un server"); } },
    GuildDeadLetterModel: createDeadLetterCollection(),
    NotificationOutboxModel: queue.model, NotificationOutboxSentModel: queue.sentModel,
    logger, withMongoRetry, canSendEmbeds: () => true
  }, createPersonalAlertRecipient({ PersonalPriceAlertModel: store, withMongoRetry }));
  const runtime = createPersonalPriceAlertRuntime({
    PersonalPriceAlertModel: store,
    fetchDeals: async () => { if (options.feedFails) throw new Error("feed cazut"); return options.feed ?? []; },
    fetchSteamAppPrices: async appIds => { steamRequests.push([...appIds]); return options.steam ?? []; },
    getDealsCacheData: () => null,
    setDealsCache: () => undefined,
    formatPrice: (value, currency) => `${value} ${describeValue(currency)}`,
    enqueueOutbox: outbox.enqueueOutbox,
    withMongoRetry,
    logger
  });
  const client = { isReady: () => true, user: { id: "bot" }, channels: { fetch: async () => null }, users: { send: async (userId: string, payload: unknown) => { await options.send?.(userId); sent.push({ userId, payload }); } } };
  const watch = (userId: string, threshold: number, language: "ro" | "en" = "ro") =>
    alerts.save({ userId, game: { name: "Portal", appId: "400" }, threshold, currency: "EUR", language });
  async function check(shouldAbort: (() => boolean) | null = null): Promise<void> {
    await runtime.checkForPersonalPriceAlerts(shouldAbort);
    for (const job of queue.jobs) {
      job.availableAt = new Date(0);
      job.lockedUntil = null;
    }
    await outbox.drainOutbox(client);
  }
  return { store, queue, alerts, sent, steamRequests, logs, watch, check };
}

test("alerta personala vine in privat o singura data, cand pretul ajunge la prag, si apoi se incheie", async () => {
  const { store, sent, watch, check } = await runtimeWith({ feed: [PORTAL] });
  await watch("u1", 1.99);
  await watch("u2", 1.5);
  await check();
  await check();

  assert.deepEqual(sent.map(message => message.userId), ["u1"]);
  assert.equal(valueAt(itemAt(sent, 0).payload, "embeds", 0, "title"), "Portal a ajuns la pretul dorit");
  assert.match(requiredText(valueAt(itemAt(sent, 0).payload, "embeds", 0, "description")), /Acum costa \*\*1\.99 EUR\*\* pe \*\*Steam\*\*; ai cerut \*\*1\.99 EUR\*\*/);
  assert.deepEqual(store.records.map(record => record.userId), ["u2"], "alerta cu prag mai mic asteapta in continuare");
});

test("o cadere scurta a bazei de date dupa trimitere nu aduce alerta personala a doua oara", async () => {
  const { store, sent, watch, check } = await runtimeWith({ feed: [PORTAL], finishFailures: 1 });
  await watch("u1", 5);
  await check();
  await check();
  assert.equal(sent.length, 1);
  assert.equal(store.records.length, 0);
});

test("pretul Steam declanseaza alerta si cand jocul lipseste din lista de reduceri sau lista nu poate fi citita", async () => {
  const { sent, steamRequests, logs, watch, check } = await runtimeWith({ feedFails: true, steam: [PORTAL] });
  await watch("u1", 5);
  await watch("u2", 5);
  await check();
  assert.deepEqual(steamRequests, [["400"]], "un joc urmarit de mai multi se cere o singura data");
  assert.equal(sent.length, 2);
  assert.match(itemAt(logs, 0), /lista de reduceri EUR/);
});

test("cine nu mai are niciun server comun cu botul nu mai este incercat la fiecare ciclu", async () => {
  let attempts = 0;
  const { store, logs, watch, check } = await runtimeWith({
    feed: [PORTAL], send: async () => { attempts++; throw Object.assign(new Error("no mutual guilds"), { code: 50278 }); }
  });
  await watch("u1", 5);
  await check();
  await check();
  assert.equal(attempts, 1);
  assert.ok(itemAt(store.records, 0).pausedAt instanceof Date);
  assert.equal(logs.filter(line => line.includes("nu a putut fi livrata")).length, 1);
});

test("un joc fara appId si cu nume prea scurt pentru potrivire nu primeste buton de alerta", () => {
  const { appId: _appId, ...withoutAppId } = PORTAL;
  assert.equal(watchIdOf({ ...withoutAppId, title: "Ib", store: "GOG" }).startsWith("price-watch:"), false);
  assert.equal(watchIdOf({ ...PORTAL, title: "Ib" }).startsWith("price-watch:"), true, "cu appId, potrivirea nu depinde de nume");
});

test("alerta vine in limba in care a fost ceruta", async () => {
  const { sent, watch, check } = await runtimeWith({ feed: [PORTAL] });
  await watch("u1", 5, "en");
  await check();
  assert.equal(valueAt(itemAt(sent, 0).payload, "embeds", 0, "title"), "Portal reached the price you wanted");
});

test("cine are mesajele private inchise isi pastreaza alertele oprite, iar o alerta noua le reporneste", async () => {
  let closed = true;
  const { store, alerts, sent, watch, check } = await runtimeWith({
    feed: [PORTAL], send: async () => { if (closed) throw Object.assign(new Error("Cannot send messages to this user"), { code: 50007 }); }
  });
  await watch("u1", 5);
  await alerts.save({ userId: "u1", game: { name: "Portal 2", appId: "620" }, threshold: 5, currency: "EUR", language: "ro" });
  await check();
  assert.ok(store.records.every(record => record.pausedAt instanceof Date));
  assert.deepEqual(await alerts.active(), []);

  closed = false;
  await alerts.save({ userId: "u1", game: { name: "Portal 2", appId: "620" }, threshold: 5, currency: "EUR", language: "ro" });
  await check();
  assert.equal(sent.length, 1);
  assert.deepEqual((await alerts.active()).map(alert => alert.gameName), ["Portal 2"]);
});

test("un cont sters pierde alerta, iar o eroare trecatoare o pastreaza pentru ciclul urmator", async () => {
  const deleted = await runtimeWith({ feed: [PORTAL], send: async () => { throw Object.assign(new Error("Unknown User"), { code: 10013 }); } });
  await deleted.watch("u1", 5);
  await deleted.check();
  assert.deepEqual(deleted.store.records, []);

  let failures = 1;
  const flaky = await runtimeWith({ feed: [PORTAL], send: async () => { if (failures-- > 0) throw new Error("Discord 500"); } });
  await flaky.watch("u1", 5);
  await flaky.check();
  assert.equal(flaky.store.records.length, 1);
  await flaky.check();
  assert.equal(flaky.sent.length, 1);
});

test("verificarea alertelor personale se opreste cand ciclul este intrerupt", async () => {
  const { sent, watch, check } = await runtimeWith({ feed: [PORTAL] });
  await watch("u1", 5);
  await check(() => true);
  assert.equal(sent.length, 0);
});

test("butoanele unei reduceri duc la magazin si pastreaza jocul, pretul, valuta si limba", () => {
  const row = dealActionRow(PORTAL, "EUR");
  assert.deepEqual(row?.components.map(button => button.label), ["Anunta-ma la pret mai mic", "Vezi pe Steam"]);
  assert.equal(valueAt(row, "components", 1, "url"), PORTAL.link);
  assert.deepEqual(readPriceWatch(watchIdOf(PORTAL)), { language: "ro", currency: "EUR", price: 1.99, game: { name: "Portal", appId: "400" } });
  assert.equal(readPriceWatch(inLanguage("en", () => watchIdOf(PORTAL)))?.language, "en");
  assert.equal(readPriceWatch("price-watch:xx:EUR:1.99:400:Portal"), null);
  assert.equal(readPriceWatch("alt-buton"), null);
});

test("butonul de pret apare doar cand poate functiona, iar identificatorul incape in limita Discord", () => {
  const long = "Un joc cu un nume foarte lung ".repeat(6).trim();
  assert.equal(watchIdOf({ ...PORTAL, title: long }).length, 100, "cu id Steam, numele poate fi scurtat");
  const { appId: _appId, ...withoutAppId } = PORTAL;
  assert.equal(watchIdOf({ ...withoutAppId, title: long }), "", "fara id Steam, un nume scurtat ar urmari alt joc");
  assert.equal(watchIdOf({ ...PORTAL, salePrice: "0" }), "", "un joc gratuit nu poate fi mai ieftin");
  assert.equal(watchIdOf({ ...PORTAL, currency: "USD" }), "", "un pret in alta valuta, neconvertit, nu se poate compara");
  assert.equal(dealActionRow({ ...PORTAL, salePrice: "0", link: "http://nesigur.example" }, "EUR"), null);
});

test("aceeasi oferta nu produce doua randuri de butoane in acelasi mesaj", () => {
  assert.equal(dealActionRows([PORTAL, { ...PORTAL, id: "d2" }, { ...PORTAL, id: "d3", appId: "620", title: "Portal 2" }], "EUR").length, 2);
});

test("o alerta trimisa ramane trimisa si daca baza de date cade mai mult decat reincercarile", async () => {
  const { store, sent, logs, watch, check } = await runtimeWith({ feed: [PORTAL], finishFailures: 2 });
  await watch("u1", 5);
  await watch("u2", 5);
  await check();
  assert.equal(sent.length, 2, "ceilalti primesc alerta in acelasi ciclu");
  assert.match(itemAt(logs, 0), /jobul ramane in coada pana reusesc/);
  await check();
  assert.equal(sent.length, 2);
  assert.equal(store.records.length, 0);
});

test("o alerta stearsa de om cat sta in coada nu mai ajunge la el", async () => {
  let failures = 1;
  const { alerts, sent, watch, check } = await runtimeWith({ feed: [PORTAL], send: async () => { if (failures-- > 0) throw new Error("Discord 500"); } });
  await watch("u1", 5);
  await check();
  assert.equal(await alerts.remove("u1", "steam-400"), true);
  await check();
  assert.deepEqual(sent, []);
});

test("o alerta trimisa se incheie si daca pretul a crescut intre timp", async () => {
  const deal = { ...PORTAL };
  const { store, queue, sent, watch, check } = await runtimeWith({ feed: [deal], finishFailures: 2 });
  await watch("u1", 5);
  await check();
  assert.equal(store.records.length, 1);
  assert.equal(itemAt(queue.jobs, 0).status, "delivered-pending");
  deal.salePrice = "9.99";
  await check();
  assert.equal(sent.length, 1);
  assert.deepEqual(store.records, []);
  assert.equal(itemAt(queue.jobs, 0).status, "delivered");
});
