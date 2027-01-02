import test from "node:test";
import assert from "node:assert/strict";

import { createDailyDigestService, type DailyDigestServiceDeps } from "../../features/daily-digest/dailyDigestService.js";
import { createUpdateNotificationService } from "../../features/update-notifications/updateNotificationService.js";
import { createDiscountNotificationService } from "../../features/discount-notifications/discountNotificationService.js";
import { dueDigestDay } from "../../features/daily-digest/dailyDigestSchedule.js";
import { dealLines, takeFitting, updateLine } from "../../features/daily-digest/dailyDigestContent.js";
import { loadModulesUnder, imports } from "../gates/sourceStructureQueries.js";
import { testMongoModels } from "../mongoModelsTestKit.js";
import { localMoment } from "../../shared/localDay.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";
import { toEntries } from "../../domain/deals/filtersCore.js";
import { normalizePendingDiscountArray, normalizePendingUpdateArray } from "../../features/notification-cycle/pendingQueueNormalization.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import { queueingChannel } from "../outboundChannelTestKit.js";
import { makeDiscountDeps, makeUpdateDeps, noopDiscordClient, normalizedUpdate } from "../notificationServiceTestKit.js";
import { firstTwo, itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";
import { errorMessage } from "../../shared/errors.js";
import { describeValue } from "../../shared/plainValues.js";

const NOON = new Date("2026-12-28T10:00:00Z");
const GAMES = [{ key: "cs2", name: "Counter-Strike 2" }];

function digestGuild(overrides: Partial<GuildSettings> = {}): GuildSettings {
  return {
    _id: "g1",
    subscribed: true, notificationChannelId: "ch-updates", notificationRoleId: "rol-u",
    discountsSubscribed: true, discountChannelId: "ch-deals", discountRoleId: "rol-d",
    digestEnabled: true, digestChannelId: "ch-digest", digestHour: 9, digestLastSentDay: "2026-12-27", timezone: "Europe/Bucharest",
    currency: "EUR",
    pendingUpdates: { cs2: [{ id: "u1", title: "Patch nou", link: "https://example.com/u1", createdAt: NOON }] },
    pendingDiscounts: [
      { hash: "mic", snapshot: { title: "Mic", link: "https://example.com/mic", salePrice: 10, normalPrice: 12.5, savings: 20, currency: "EUR", discountPercent: 20, store: "Steam" } },
      { hash: "mare", snapshot: { title: "Mare", link: "https://example.com/mare", salePrice: 5, normalPrice: 25, savings: 80, currency: "EUR", discountPercent: 80, store: "Epic" } }
    ],
    ...overrides
  };
}

function makeDigest(guild: GuildSettings, overrides: Partial<DailyDigestServiceDeps> = {}) {
  const sent: Record<string, unknown>[] = [];
  const marked: string[] = [];
  const queued = new Set<string>();
  const disabled: string[] = [];
  const writes: { filter: Record<string, unknown>; update: Record<string, unknown> }[] = [];
  const service = createDailyDigestService({
    GuildModel: {
      find: () => ({ lean: async () => [guild] }),
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => { writes.push({ filter, update }); return { matchedCount: 1 }; }
    },
    logger: () => undefined,
    runConcurrent: makeUpdateDeps().deps.runConcurrent,
    resolveOutboundChannel: async ({ channelId }) => ({ abort: false, channel: queueingChannel(requiredText(channelId), async payload => { sent.push(payload); }, queued) }),
    canAnnounceUpdate: async () => true,
    seedSeenUpdates: async (_guild, entries) => { marked.push(...entries.map(entry => `${entry.gameKey}/${entry.updateId}`)); },
    canAnnounceDiscount: async () => true,
    seedSeenDiscounts: async (_guild, hashes) => { marked.push(...hashes); },
    disableDigestForChannelError: async (_guild, channelId) => { disabled.push(channelId); return { matchedCount: 1 }; },
    transientErrorMessage: err => errorMessage(err),
    normalizePendingUpdateArray, normalizePendingDiscountArray, toEntries,
    formatPrice: (value, currency) => `${value} ${describeValue(currency)}`,
    DEFAULT_CURRENCY: "EUR",
    GUILD_PROCESS_CONCURRENCY: 2,
    now: () => NOON,
    ...overrides
  });
  return { sent, marked, queued, disabled, writes, run: () => service.checkForDailyDigests(noopDiscordClient, GAMES) };
}

test("rezumatul zilnic: update-uri si reduceri intr-un singur mesaj, cu ambele roluri si reducerile mari primele", async () => {
  const digest = makeDigest(digestGuild());
  await digest.run();

  assert.equal(digest.sent.length, 1);
  const message = itemAt(digest.sent, 0);
  assert.equal(message.content, "**Rezumatul zilei 28.12.2026** <@&rol-u> <@&rol-d>");
  assert.deepEqual(message.allowedMentions, { roles: ["rol-u", "rol-d"] });
  const [updates, deals] = firstTwo(listOf(message.embeds).map(recordOf));
  assert.equal(updates.description, "• **Counter-Strike 2** — [Patch nou](https://example.com/u1)");
  assert.match(requiredText(deals.description), /^• \[Mare\]\(https:\/\/example\.com\/mare\) — \*\*5 EUR\*\* \(-80%\) — Epic\n• \[Mic\]/);
  assert.deepEqual(digest.marked, ["cs2/u1", "mare", "mic"]);
  assert.deepEqual(digest.writes, [{
    filter: { _id: "g1", digestEnabled: true, digestChannelId: "ch-digest" },
    update: { $set: { digestLastSentDay: "2026-12-28" } }
  }]);
});

test("rezumatul zilnic: ora si ziua sunt cele locale, iar ziua deja trimisa nu se repeta", () => {
  assert.deepEqual(localMoment(new Date("2026-12-28T22:30:00Z"), "Europe/Bucharest"), { day: "2026-12-29", hour: 0 });
  const at = (iso: string, overrides: Partial<GuildSettings> = {}) => dueDigestDay(digestGuild(overrides), new Date(iso));
  assert.equal(at("2026-12-28T06:59:00Z"), null, "08:59 la Bucuresti");
  assert.equal(at("2026-12-28T07:00:00Z"), "2026-12-28");
  assert.equal(at("2026-12-28T07:00:00Z", { digestLastSentDay: "2026-12-28" }), null);
  assert.equal(at("2026-12-28T07:00:00Z", { timezone: "Nu/Exista" }), null, "un fus gresit cade pe UTC, unde e abia 07:00");
  assert.equal(at("2026-12-28T12:00:00Z", { digestEnabled: false }), null);
});

test("rezumatul zilnic: o zi fara noutati marcheaza ziua si nu trimite nimic", async () => {
  const digest = makeDigest(digestGuild({ pendingUpdates: {}, pendingDiscounts: [] }));
  await digest.run();
  assert.deepEqual(digest.sent, []);
  assert.equal(digest.writes.length, 1);
});

test("rezumatul zilnic: un modul oprit sau un joc scos din watchlist nu apare", async () => {
  const digest = makeDigest(digestGuild({ enabledGames: ["alt-joc"], discountsSubscribed: false }));
  await digest.run();
  assert.deepEqual(digest.sent, []);
  assert.deepEqual(digest.marked, []);
});

test("rezumatul zilnic: ce a fost deja trimis nu se repeta", async () => {
  const digest = makeDigest(digestGuild(), { canAnnounceDiscount: async () => false });
  await digest.run();
  assert.equal(listOf(itemAt(digest.sent, 0).embeds).length, 1);
  assert.equal(itemAt(digest.sent, 0).content, "**Rezumatul zilei 28.12.2026** <@&rol-u>", "rolul reducerilor nu e chemat degeaba");
});

test("rezumatul zilnic: o trimitere esuata nu marcheaza nimic si lasa ziua netrimisa", async () => {
  const digest = makeDigest(digestGuild(), {
    resolveOutboundChannel: async () => ({ abort: false, channel: queueingChannel("ch-digest", async () => { throw new Error("ECONNRESET"); }) })
  });
  await digest.run();
  assert.deepEqual(digest.marked, []);
  assert.deepEqual(digest.writes, []);
  assert.deepEqual(digest.disabled, []);
});

test("rezumatul zilnic: daca botul s-a oprit dupa punerea in coada, verificarea urmatoare doar completeaza marcajele", async () => {
  let stopped = true;
  const marked: string[] = [];
  const digest = makeDigest(digestGuild(), {
    seedSeenUpdates: async (_guild, entries) => {
      if (stopped) throw new Error("bot oprit");
      marked.push(...entries.map(entry => entry.updateId));
    }
  });
  await digest.run();
  assert.deepEqual([digest.sent.length, digest.writes.length], [1, 0]);
  stopped = false;
  await digest.run();
  assert.equal(digest.sent.length, 1, "ziua nu se trimite a doua oara");
  assert.deepEqual([...marked, ...digest.marked], ["u1", "mare", "mic"]);
  assert.equal(digest.writes.length, 1);
});

test("rezumatul zilnic: o noutate aparuta dupa punerea in coada asteapta rezumatul de maine", async () => {
  const guild = digestGuild({ pendingUpdates: {} });
  const digest = makeDigest(guild);
  digest.queued.add("digest:2026-12-28").add("discount:mare");
  await digest.run();
  assert.equal(digest.sent.length, 0);
  assert.deepEqual(digest.marked, ["mare"], "\"mic\" nu a fost anuntat, deci nu se marcheaza");
});

test("rezumatul zilnic: ce nu incape ramane nemarcat pentru a doua zi, iar mesajul respecta limita Discord", async () => {
  const pendingDiscounts = Array.from({ length: 60 }, (_, index) => ({
    hash: `h${index}`,
    snapshot: { title: `Joc ${index} ${"x".repeat(80)}`, link: `https://example.com/${"a".repeat(60)}${index}`, salePrice: 5, normalPrice: 10, savings: 50, currency: "EUR", discountPercent: 50, store: "Steam" }
  }));
  const digest = makeDigest(digestGuild({ pendingUpdates: {}, pendingDiscounts }));
  await digest.run();
  const embed = itemAt(listOf(itemAt(digest.sent, 0).embeds).map(recordOf), 0);
  assert.ok(requiredText(embed.description).length <= 2700);
  assert.ok(digest.marked.length > 5 && digest.marked.length < 60);
  assert.equal(recordOf(embed.footer).text, `Inca ${60 - digest.marked.length} raman pentru rezumatul de maine.`);
});

test("rezumatul zilnic: titlurile nu pot strica linkul si nu pot chema pe cineva", () => {
  const { text } = updateLine({ gameKey: "cs2", update: { id: "u", title: "[Hot](https://rau.example) @everyone", link: "https://example.com/a_(b)" } }, "CS2");
  assert.equal(text, "**CS2** — [(Hot)(https\\://rau.example) \\@everyone](https://example.com/a_%28b%29)");
  assert.equal(updateLine({ gameKey: "cs2", update: { id: "u", title: "T", link: "javascript:alert(1)" } }, undefined).text, "**cs2** — T");
  assert.deepEqual(dealLines([{ hash: "fara", snapshot: null }], "EUR", String), []);
  assert.deepEqual(takeFitting([{ item: 1, text: "a".repeat(2690) }, { item: 2, text: "b".repeat(50) }, { item: 3, text: "c" }]).map(line => line.item), [1, 3]);
});

test("cu rezumatul pornit, verificarile de update-uri si reduceri doar strang, nu trimit", async () => {
  const updates = makeUpdateDeps();
  const stored = { digestEnabled: true, digestChannelId: "ch-digest", enabledGames: [], pendingUpdates: { fortnite: [{ id: "ieri", title: "Ieri", createdAt: new Date(Date.now() - 30 * 60 * 60 * 1000) }] } };
  await createUpdateNotificationService(updates.deps).processGuildUpdates(
    noopDiscordClient,
    { _id: "g1", subscribed: true, notificationChannelId: "channel-1", seenHashVersionUpdates: 2, ...stored },
    [{ game: { key: "cs2", name: "CS2" }, latest: normalizedUpdate({ id: "u-cs2" }), error: null }]
  );
  assert.deepEqual([updates.sentPayloads.length, updates.marked.length], [0, 0]);
  const pendingUpdates = recordOf(recordOf(recordOf(updates.updateOneCalls.at(-1)?.update).$set).pendingUpdates);
  assert.deepEqual(Object.keys(pendingUpdates).sort(), ["cs2", "fortnite"], "un update de ieri nu expira inainte de rezumat");

  const discounts = makeDiscountDeps();
  await createDiscountNotificationService(discounts.deps).processGuildDiscounts(
    noopDiscordClient,
    { _id: "g1", discountsSubscribed: true, discountChannelId: "channel-d", seenHashVersionDiscounts: 2, pendingDiscounts: [], digestEnabled: true, digestChannelId: "ch-digest" },
    [{ id: "d1", title: "Joc" }]
  );
  assert.deepEqual([discounts.sentPayloads.length, discounts.marked.length], [0, 0]);
  const pendingDiscounts = listOf(recordOf(recordOf(discounts.updateOneCalls.at(-1)?.update).$set).pendingDiscounts);
  assert.deepEqual(pendingDiscounts.map(item => recordOf(item).hash), ["d1"]);
});

test("dupa oprirea rezumatului, ce s-a strans pleaca imediat in canalele obisnuite", async () => {
  const stopped = { digestEnabled: false, digestChannelId: null };
  const updates = makeUpdateDeps();
  await createUpdateNotificationService(updates.deps).processGuildUpdates(noopDiscordClient, {
    _id: "g1", subscribed: true, notificationChannelId: "channel-1", seenHashVersionUpdates: 2, enabledGames: [], ...stopped,
    pendingUpdates: { cs2: [{ id: "strans", title: "Strans", createdAt: new Date() }] }
  }, []);
  assert.deepEqual(updates.marked, [{ guildId: "g1", gameKey: "cs2", updateId: "strans" }]);
  assert.equal(updates.sentPayloads.length, 1);
});

test("un update vechi de peste 24 de ore, strans de rezumat, pleaca dupa oprirea lui", async () => {
  const collecting = makeUpdateDeps();
  const guild = { _id: "g1", subscribed: true, notificationChannelId: "channel-1", seenHashVersionUpdates: 2, enabledGames: [] };
  const old = { id: "vechi", title: "Vechi", createdAt: new Date(Date.now() - 30 * 60 * 60 * 1000) };
  await createUpdateNotificationService(collecting.deps).processGuildUpdates(noopDiscordClient, {
    ...guild, digestEnabled: true, digestChannelId: "ch-digest", pendingUpdates: { cs2: [old] }
  }, []);
  const held = recordOf(recordOf(recordOf(collecting.updateOneCalls.at(-1)?.update).$set).pendingUpdates);

  async function sentAfterStop(cs2: unknown): Promise<string[]> {
    const stopped = makeUpdateDeps();
    await createUpdateNotificationService(stopped.deps).processGuildUpdates(noopDiscordClient, {
      ...guild, digestEnabled: false, digestChannelId: null, pendingUpdates: { cs2: normalizePendingUpdateArray(cs2) }
    }, []);
    return stopped.marked.map(mark => mark.updateId);
  }

  assert.deepEqual(await sentAfterStop(held.cs2), ["vechi"]);
  assert.deepEqual(await sentAfterStop([old]), [], "fara rezumat, limita obisnuita ramane");
  const guildPath = testMongoModels().GuildModel.schema.path("pendingUpdates.$*");
  assert.match(JSON.stringify(Object.keys(recordOf(recordOf(recordOf(guildPath).schema).paths))), /heldForDigestAt/, "campul nu se pierde la salvarea in baza de date");
});

test("rezumatul zilnic amana doar update-urile si reducerile", () => {
  const delayed = loadModulesUnder(["features"], file => file.endsWith("NotificationService.ts") || file.endsWith("Notifier.ts") || file.endsWith("AlertService.ts"));
  assert.ok(delayed.length >= 5);
  assert.deepEqual(
    delayed.filter(module => imports(module).some(entry => JSON.stringify(entry).includes("dailyDigestSchedule"))).map(module => module.relativePath.split("/").at(-1)).sort(),
    ["discountNotificationService.ts", "updateNotificationService.ts"]
  );
});

test("rezumatul zilnic pleaca in limba aleasa de server", async () => {
  const digest = makeDigest(digestGuild({ language: "en" }));
  await digest.run();
  const text = JSON.stringify(digest.sent);
  assert.match(text, /Digest for 28\.12\.2026/);
  assert.doesNotMatch(text, /Rezumatul/);
});

test("o reducere salvata incomplet nu ajunge in rezumat", () => {
  const complete = { title: "Joc", link: "https://example.com/joc", store: "Steam", salePrice: 5, normalPrice: 10, savings: 50, currency: "EUR" };
  const pending = normalizePendingDiscountArray([{ hash: "buna", snapshot: complete }, { hash: "fara-titlu", snapshot: { ...complete, title: 7 } }, { hash: "fara-pret", snapshot: { ...complete, salePrice: undefined } }]);
  assert.deepEqual(dealLines(pending, "EUR", String).map(line => line.item.hash), ["buna"]);
});
