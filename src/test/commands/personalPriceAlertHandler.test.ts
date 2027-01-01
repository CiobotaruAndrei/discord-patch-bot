import test from "node:test";
import assert from "node:assert/strict";

import personalPriceAlertHandler from "../../features/personal-alerts/commands/personalPriceAlertHandler.js";
import { UserFacingError, errorMessage } from "../../shared/errors.js";
import { MAX_PERSONAL_PRICE_ALERTS } from "../../features/personal-alerts/personalPriceAlertRepository.js";
import { personalPriceAlertStore } from "../personalPriceAlertStore.js";
import { valueAt } from "../recordedValuePath.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";
import { describeValue } from "../../shared/plainValues.js";

const GAMES = [{ key: "cs2", name: "Counter-Strike 2", appId: "730" }];

interface RunOptions { joc?: string; pret?: number; valuta?: string; guild?: boolean; userId?: string }

function harness(overrides: Partial<Parameters<typeof personalPriceAlertHandler.buildCommandHandler>[0]> = {}) {
  const store = personalPriceAlertStore();
  const replies: string[] = [];
  const deferredPrivately: Array<boolean | undefined> = [];
  const handler = personalPriceAlertHandler.buildCommandHandler({
    PersonalPriceAlertModel: store,
    findSteamGame: async (_games, query) => query === "Portal" ? { id: "400", name: "Portal" } : null,
    getGuildSettings: async guildId => ({ _id: guildId, currency: "RON" }),
    enforceCooldown: async () => true,
    safeDefer: async (_interaction, ephemeral) => { deferredPrivately.push(ephemeral); },
    safeEdit: async (_interaction, payload) => { replies.push(requiredText(valueAt(payload, "content"))); },
    formatPrice: (value, currency) => `${value} ${describeValue(currency)}`,
    DEFAULT_CURRENCY: "USD",
    ...overrides
  });
  const run = (subcommand: string, options: RunOptions = {}) => handler.handle({
    commandName: "personal-price-alert",
    user: { id: options.userId ?? "u1" },
    guild: options.guild === false ? null : { id: "g1" },
    followUp: async payload => { replies.push(requiredText(valueAt(payload, "content"))); },
    options: {
      getSubcommand: () => subcommand,
      getString: name => (name === "joc" ? options.joc : options.valuta) ?? null,
      getNumber: () => options.pret ?? null
    }
  }, GAMES);
  const press = (customId: string, userId = "u1") => handler.handle({ customId, user: { id: userId }, guild: { id: "g1" } }, GAMES);
  return { store, replies, deferredPrivately, handler, run, press };
}

test("/personal-price-alert add salveaza jocul din catalog sau de pe Steam, doar pentru cel care a cerut", async () => {
  const { store, replies, deferredPrivately, run } = harness();
  await run("add", { joc: "cs2", pret: 5 });
  await run("add", { joc: "Portal", pret: 2, valuta: "EUR" });
  assert.deepEqual(store.records.map(({ userId, gameName, appId, threshold, currency }) => ({ userId, gameName, appId, threshold, currency })), [
    { userId: "u1", gameName: "Counter-Strike 2", appId: "730", threshold: 5, currency: "RON" },
    { userId: "u1", gameName: "Portal", appId: "400", threshold: 2, currency: "EUR" }
  ]);
  assert.match(itemAt(replies, 0), /Iti scriu in privat cand \*\*Counter-Strike 2\*\* ajunge la \*\*5 RON\*\*/);
  assert.deepEqual(deferredPrivately, [true, true], "alertele personale nu apar in canal");
});

test("fara valuta, alerta personala foloseste valuta serverului, iar in privat pe cea implicita", async () => {
  const { store, handler, run } = harness();
  await run("add", { joc: "cs2", pret: 5 });
  assert.equal(itemAt(store.records, 0).currency, "RON");
  await run("add", { joc: "cs2", pret: 5, guild: false });
  assert.equal(itemAt(store.records, 0).currency, "USD");
  const inPrivate = { isChatInputCommand: () => true, commandName: "personal-price-alert", guild: null, options: { getSubcommand: () => "list", getString: () => null, getNumber: () => null } };
  assert.equal(handler.canHandle(inPrivate), true, "comanda merge si in mesajele private");
});

test("adaugarea aceluiasi joc schimba pretul, iar dupa 25 de jocuri diferite se opreste", async () => {
  const { store, replies, run } = harness({ findSteamGame: async (_games, query) => ({ id: query, name: `Joc ${query}` }) });
  for (let index = 1; index <= MAX_PERSONAL_PRICE_ALERTS; index++) await run("add", { joc: String(index), pret: 5 });
  await run("add", { joc: "1", pret: 3 });
  assert.equal(itemAt(store.records, 0).threshold, 3);
  await run("add", { joc: "999", pret: 5 });
  assert.equal(store.records.length, MAX_PERSONAL_PRICE_ALERTS);
  assert.match(replies.at(-1) ?? "", /Ai deja 25 alerte personale/);
});

test("un joc negasit sau un pret invalid nu salveaza nimic", async () => {
  const { store, replies, run } = harness();
  await run("add", { joc: "necunoscut", pret: 5 });
  await run("add", { joc: "cs2", pret: 0 });
  assert.deepEqual(store.records, []);
  assert.match(itemAt(replies, 0), /Nu am gasit jocul `necunoscut`/);
  assert.match(itemAt(replies, 1), /mai mare decat 0/);
});

test("/personal-price-alert remove sterge doar alerta proprie, dupa cheie sau nume", async () => {
  const { store, replies, run } = harness();
  await run("add", { joc: "cs2", pret: 5, userId: "u2" });
  await run("remove", { joc: "Counter-Strike 2" });
  assert.equal(store.records.length, 1, "alerta altcuiva ramane");
  assert.match(replies.at(-1) ?? "", /Nu ai nicio alerta/);
  await run("remove", { joc: "counter-strike 2", userId: "u2" });
  assert.deepEqual(store.records, []);
});

test("/personal-price-alert list arata doar alertele proprii si pe cele oprite", async () => {
  const { store, replies, run } = harness();
  await run("list");
  assert.match(itemAt(replies, 0), /Nu ai alerte personale/);
  await run("add", { joc: "cs2", pret: 5 });
  await run("add", { joc: "Portal", pret: 2, userId: "u2" });
  await run("list");
  assert.equal(replies.at(-1), "- **Counter-Strike 2**: 5 RON");
  itemAt(store.records, 0).pausedAt = new Date();
  await run("list");
  assert.match(replies.at(-1) ?? "", /5 RON, oprita\nAlertele oprite/);
});

test("/personal-price-alert list imparte in pagini 25 de alerte cu nume lungi", async () => {
  const { store, replies, run } = harness();
  await run("add", { joc: "cs2", pret: 5 });
  const [first] = store.records;
  store.records.splice(0, 1, ...Array.from({ length: 25 }, (_, index) => ({ ...first, _id: `u1:${index}`, gameKey: String(index), gameName: `${index} `.padEnd(80, "x"), pausedAt: new Date() })));
  const before = replies.length;
  await run("list");
  const pages = replies.slice(before);
  assert.ok(pages.length > 1 && pages.every(page => page.length <= 2000));
  assert.equal(pages.join("\n").split("oprita").length - 1, 25);
});

test("butonul de sub o reducere cere un pret mai mic decat cel actual", async () => {
  const { store, replies, press } = harness();
  await press("price-watch:ro:EUR:1.99:400:Portal");
  assert.equal(itemAt(store.records, 0).threshold, 1.98);
  assert.equal(itemAt(store.records, 0).currency, "EUR");
  await press("price-watch:ro:EUR:0.01:620:Portal 2");
  assert.equal(store.records.length, 1);
  assert.match(replies.at(-1) ?? "", /cel mai mic pret posibil/);
  await press("price-watch:en:EUR:1.99:400:Portal");
  assert.match(replies.at(-1) ?? "", /I will message you privately/);
});

test("o eroare a bazei de date este explicata si isi pastreaza cauza", async () => {
  const { replies, run } = harness({ getGuildSettings: async () => { throw new Error("Mongo picat"); } });
  await assert.rejects(async () => await run("add", { joc: "cs2", pret: 5 }), error => error instanceof UserFacingError
    && /Reincearca peste cateva minute/.test(error.message)
    && errorMessage(error.cause) === "Mongo picat");
  assert.equal(replies.length, 0);
});
