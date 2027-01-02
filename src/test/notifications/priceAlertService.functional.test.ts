import test from "node:test";
import { valueAt } from "../recordedValuePath.js";
import assert from "node:assert/strict";
import { recordOf } from "../../shared/unknownValues.js";

import { cheapestMatchingDeal, dealMatchesPriceAlert } from "../../domain/deals/priceAlertMatching.js";
import { createPriceAlertService, numericPrice } from "../../features/price-alerts/priceAlertService.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import type { PriceAlertRule } from "../../features/guild-config/notificationSettingsTypes.js";
import { queueingChannel } from "../outboundChannelTestKit.js";
import { makeNotificationDiscordClient } from "../typedTestBuilders.js";
import { itemAt } from "../itemAt.js";
import { describeValue } from "../../shared/plainValues.js";

const alert: PriceAlertRule = {
  gameKey: "elden-ring",
  gameName: "Elden Ring",
  appId: "1245620",
  aliases: ["elden ring"],
  threshold: 30,
  currency: "EUR",
  triggeredAt: null
};

test("price alert matcher prefera appId si selecteaza cea mai ieftina oferta", () => {
  const deals = [
    { title: "Elden Ring", appId: "1245620", salePrice: "29.99", store: "Steam" },
    { title: "Elden Ring Deluxe Edition", salePrice: "24,50", store: "Epic Games" },
    { title: "Alta oferta", salePrice: 1 }
  ];
  assert.equal(dealMatchesPriceAlert(itemAt(deals, 0), alert), true);
  assert.equal(dealMatchesPriceAlert(itemAt(deals, 2), alert), false);
  assert.equal(numericPrice("EUR 24,50"), 24.5);
  for (const text of ["1.299,99 lei", "$1,299.99", "1 299,99"]) assert.equal(numericPrice(text), 1299.99, text);
  assert.equal(numericPrice("1.234.567"), 1234567);
  assert.equal(cheapestMatchingDeal(deals, alert)?.price, 24.5);
});

test("alerta de pret nu porneste pentru alt joc din serie, DLC sau alt appId", () => {
  const portal: PriceAlertRule = { ...alert, gameKey: "portal", gameName: "Portal", appId: "400", aliases: [] };
  assert.equal(dealMatchesPriceAlert({ title: "Portal 2" }, portal), false);
  assert.equal(dealMatchesPriceAlert({ title: "Portal", appId: "620" }, portal), false);
  assert.equal(dealMatchesPriceAlert({ title: "Elden Ring Nightreign" }, alert), false);
  for (const title of ["ELDEN RING™", "Elden Ring - Game of the Year Edition", "Elden Ring GOTY", "Elden Ring: Special Edition", "Elden Ring Deluxe", "Elden Ring - Digital Deluxe", "Elden Ring Ultimate"]) {
    assert.equal(dealMatchesPriceAlert({ title }, alert), true, title);
  }
});

function makeService(waiting = true, rearmAbsentCycles = 3) {
  const updates: Array<{ filter: Record<string, unknown>; update: Record<string, unknown>; options?: Record<string, unknown> | undefined }> = [];
  const sent: Array<Record<string, unknown>> = [];
  const questions: unknown[] = [];
  const queued = new Set<string>();
  const service = createPriceAlertService({
    GuildModel: {
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) => {
        updates.push({ filter, update, options });
        return { matchedCount: 1, modifiedCount: 1 };
      },
      exists: async (filter: unknown) => { questions.push(filter); return waiting ? { _id: "guild-1" } : null; }
    },
    logger: () => undefined,
    resolveOutboundChannel: async () => ({
      abort: false,
      channel: queueingChannel("deals-channel", async payload => { sent.push(recordOf(payload)); }, queued)
    }),
    disableDiscountsForChannelError: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    formatPrice: (value, currency) => `${value} ${describeValue(currency)}`,
    rearmAbsentCycles
  });
  return { service, updates, sent, questions, queued };
}

function guild(rule: PriceAlertRule): GuildSettings {
  return {
    _id: "guild-1",
    discountsSubscribed: true,
    discountChannelId: "deals-channel",
    priceAlerts: [rule]
  };
}

test("price alert service trimite o singura alerta sub prag", async () => {
  const { service, updates, sent } = makeService(true);
  const deals = new Map([["EUR", [{
    id: "deal-1",
    title: "Elden Ring",
    appId: "1245620",
    salePrice: 25,
    store: "Steam",
    link: "https://example.com/elden-ring"
  }]]]);

  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(alert), deals);

  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /Alerta de pret: Elden Ring/);
  assert.ok(updates.some(call => JSON.stringify(call.filter).includes("$elemMatch")));
});

test("price alert: o alerta ajunsa in coada, dar nemarcata, nu mai pleaca a doua oara; rearmata, pleaca din nou", async () => {
  const { service, updates, sent } = makeService();
  const deals = new Map([["EUR", [{ title: "Elden Ring", appId: "1245620", salePrice: 25, store: "Steam" }]]]);
  const armed = { ...alert, armedAt: new Date("2026-06-24T06:00:00Z") };
  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(armed), deals);
  updates.length = 0;
  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(armed), deals);
  assert.equal(sent.length, 1);
  assert.ok(recordOf(itemAt(updates, 0).update.$set)["priceAlerts.$.triggeredAt"], "marcajul lipsa se completeaza");
  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild({ ...armed, armedAt: new Date("2026-06-25T06:00:00Z") }), deals);
  assert.equal(sent.length, 2, "acelasi pret, dar alerta a fost rearmata intre timp");
});

test("price alert: o trimitere esuata lasa alerta armata", async () => {
  const { updates } = makeService();
  const service = createPriceAlertService({
    GuildModel: { updateOne: async (filter, update) => { updates.push({ filter: recordOf(filter), update: recordOf(update) }); return {}; }, exists: async () => ({ _id: "guild-1" }) },
    logger: () => undefined,
    resolveOutboundChannel: async () => ({ abort: false, channel: queueingChannel("deals-channel", async () => { throw new Error("discord 500"); }) }),
    disableDiscountsForChannelError: async () => ({}),
    formatPrice: String,
    rearmAbsentCycles: 3
  });
  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(alert), new Map([["EUR", [{ title: "Elden Ring", appId: "1245620", salePrice: 25 }]]]));
  assert.deepEqual(updates, []);
});

test("price alert service nu trimite daca alerta a fost declansata sau stearsa intre timp", async () => {
  const { service, sent } = makeService(false);
  const deals = new Map([["EUR", [{ title: "Elden Ring", appId: "1245620", salePrice: 25 }]]]);

  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(alert), deals);

  assert.equal(sent.length, 0);
});

test("price alert service rearmeaza alerta dupa ce pretul urca peste prag", async () => {
  const { service, updates, sent } = makeService(true);
  const triggered = { ...alert, triggeredAt: new Date("2026-06-24T06:00:00Z") };
  const deals = new Map([["EUR", [{ title: "Elden Ring", appId: "1245620", salePrice: 40 }]]]);

  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(triggered), deals);

  assert.equal(sent.length, 0);
  assert.ok(updates.some(call => {
    const setDoc = recordOf(call.update.$set);
    return setDoc["priceAlerts.$[alert].triggeredAt"] === null;
  }));
});

test("price alert service rearmeaza dupa N cicluri in care jocul lipseste din feed-ul de reduceri (oferta s-a terminat)", async () => {
  const { service, updates, sent } = makeService(true, 2);
  const triggered = { ...alert, triggeredAt: new Date("2026-06-24T06:00:00Z"), absentCycles: 1 };
  const deals = new Map([["EUR", [{ title: "Cu totul alt joc", salePrice: 5 }]]]);

  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(triggered), deals);

  assert.equal(sent.length, 0);
  const rearm = updates.find(call => {
    const setDoc = recordOf(call.update.$set);
    return setDoc["priceAlerts.$[alert].triggeredAt"] === null;
  });
  assert.ok(rearm, "alerta s-a rearmat la al doilea ciclu de absenta (absentCycles 1 -> 2 >= prag)");
  assert.equal(recordOf(rearm.update.$set)["priceAlerts.$[alert].absentCycles"], 0, "contorul de absenta se reseteaza la rearmare");
});

test("price alert service doar incrementeaza contorul de absenta sub pragul de rearmare (nu rearmeaza inca)", async () => {
  const { service, updates, sent } = makeService(true, 3);
  const triggered = { ...alert, triggeredAt: new Date("2026-06-24T06:00:00Z"), absentCycles: 0 };
  const deals = new Map([["EUR", [{ title: "Cu totul alt joc", salePrice: 5 }]]]);

  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(triggered), deals);

  assert.equal(sent.length, 0);
  assert.equal(updates.length, 1);
  const setDoc = recordOf(itemAt(updates, 0).update.$set);
  assert.equal(setDoc["priceAlerts.$[alert].absentCycles"], 1, "contorul creste la 1");
  assert.ok(!("priceAlerts.$[alert].triggeredAt" in setDoc), "nu se rearmeaza inca (sub prag)");
});

test("price alert service NU rearmeaza pe esec global de sursa (moneda lipseste din feed) - nicio scriere", async () => {
  const { service, updates, sent } = makeService(true, 1);
  const triggered = { ...alert, triggeredAt: new Date("2026-06-24T06:00:00Z"), absentCycles: 5 };
  const dealsWithoutCurrency = new Map<string, DealInfo[]>();

  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(triggered), dealsWithoutCurrency);

  assert.equal(sent.length, 0);
  assert.equal(updates.length, 0, "fara feed pentru moneda (esec de sursa) nu se observa nimic, deci nu se rearmeaza");
});

test("price alert service reseteaza contorul de absenta cand jocul reapare in feed", async () => {
  const { service, updates } = makeService(true);
  const observed = { ...alert, triggeredAt: new Date("2026-06-24T06:00:00Z"), absentCycles: 2 };
  const deals = new Map([["EUR", [{ title: "Elden Ring", appId: "1245620", salePrice: 25 }]]]);

  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(observed), deals);

  assert.ok(updates.some(call => {
    const setDoc = recordOf(call.update.$set);
    return setDoc["priceAlerts.$[alert].absentCycles"] === 0;
  }), "observarea jocului reseteaza absentCycles la 0");
});

test("alerta in RON compara pretul convertit si spune pretul afisat de magazin", async () => {
  const ronAlert: PriceAlertRule = { ...alert, currency: "RON", threshold: 100 };
  const deal = { steamAppID: "1245620", salePrice: "38.99", store: "Steam", currency: "EUR" };
  const converted = { ...deal, convertedPrice: { amount: 208.56, currency: "RON" } };
  assert.equal(cheapestMatchingDeal([converted], ronAlert)?.price, 208.56);
  assert.equal(cheapestMatchingDeal([deal], ronAlert), null, "fara curs, 38.99 EUR nu inseamna 38.99 lei");
  const { service, sent } = makeService();
  const guild: GuildSettings = { _id: "g1", discountsSubscribed: true, discountChannelId: "deals-channel", priceAlerts: [{ ...ronAlert, threshold: 208.56 }] };
  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild, new Map([["RON", [converted]]]));
  assert.match(JSON.stringify(sent[0]), /208\.56 RON\*\* \(aproximativ, din 38\.99 EUR\), la sau sub pragul configurat/);
});

test("alerta declansata nu se rearmeaza cat timp pretul nu a putut fi verificat", async () => {
  const triggered: PriceAlertRule = { ...alert, triggeredAt: new Date(), absentCycles: 2 };
  const guild: GuildSettings = { _id: "g1", priceAlerts: [triggered] };
  const otherDeal = [{ title: "Alt joc", salePrice: "5.00", currency: "EUR" }];
  const incomplete = makeService();
  await incomplete.service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild, new Map([["EUR", otherDeal]]), new Set(["EUR"]));
  assert.equal(incomplete.updates.length, 0);
  const complete = makeService();
  await complete.service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild, new Map([["EUR", otherDeal]]));
  assert.equal(complete.updates.length, 1);
});

test("un pret peste prag citit doar din unele magazine nu rearmeaza alerta declansata", async () => {
  const triggered: PriceAlertRule = { ...alert, triggeredAt: new Date(), absentCycles: 0 };
  const guild: GuildSettings = { _id: "g1", priceAlerts: [triggered] };
  const steamOnly = [{ title: "Elden Ring", appId: "1245620", salePrice: 40, store: "Steam" }];
  const partial = makeService();
  await partial.service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild, new Map([["EUR", steamOnly]]), new Set(["EUR"]));
  assert.equal(partial.updates.length, 0, "oferta mai ieftina poate fi inca activa in magazinul care nu a raspuns");
  const complete = makeService();
  await complete.service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild, new Map([["EUR", steamOnly]]));
  assert.equal(complete.updates.length, 1);
});

test("price alert: o alerta care nu se poate evalua nu le pierde pe cele deja declansate", async () => {
  const sent: unknown[] = [];
  const warnings: string[] = [];
  const service = createPriceAlertService({
    GuildModel: {
      updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
      exists: async filter => {
        if (JSON.stringify(filter).includes("hades")) throw new Error("mongo indisponibil");
        return { _id: "guild-1" };
      }
    },
    logger: (_level, _context, message) => { warnings.push(message); },
    resolveOutboundChannel: async () => ({ abort: false, channel: queueingChannel("deals-channel", async payload => { sent.push(payload); }) }),
    disableDiscountsForChannelError: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    formatPrice: (value, currency) => `${value} ${describeValue(currency)}`,
    rearmAbsentCycles: 3
  });
  const hades: PriceAlertRule = { ...alert, gameKey: "hades", gameName: "Hades", appId: "1145360", aliases: [] };
  const deals = new Map([["EUR", [
    { id: "d1", title: "Elden Ring", appId: "1245620", salePrice: 25, store: "Steam", link: "https://example.com/1" },
    { id: "d2", title: "Hades", appId: "1145360", salePrice: 5, store: "Steam", link: "https://example.com/2" }
  ]]]);
  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), { ...guild(alert), priceAlerts: [alert, hades] }, deals);
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /Elden Ring/);
  assert.match(warnings.join(" "), /hades/);
});

test("price alert: intrebarea finala cere pragul evaluat, ca un prag schimbat intre timp sa nu porneasca alerta noua", async () => {
  const { service, questions } = makeService(false);
  const deals = new Map([["EUR", [{ id: "d1", title: "Elden Ring", appId: "1245620", salePrice: 25, store: "Steam", link: "https://example.com/1" }]]]);
  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(alert), deals);
  assert.equal(valueAt(questions[0], "priceAlerts", "$elemMatch", "threshold"), alert.threshold);
});

test("alerta de pret nu se rearmeaza cat timp magazinul care a declansat-o nu raspunde", async () => {
  const triggered: PriceAlertRule = { ...alert, triggeredAt: new Date("2026-06-24T06:00:00Z"), triggeredStore: "Epic Games", absentCycles: 5 };
  const feeds = {
    "Steam peste prag": [{ title: "Elden Ring", appId: "1245620", salePrice: 40, store: "Steam" }],
    "jocul lipseste": [{ title: "Cu totul alt joc", salePrice: 5, store: "Steam" }]
  };
  for (const [name, deals] of Object.entries(feeds)) {
    const missing = makeService(true, 1);
    await missing.service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(triggered), new Map([["EUR", deals]]), new Set(), new Map([["EUR", new Set(["Epic Games"])]]));
    assert.equal(missing.updates.length, 0, name);

    const answered = makeService(true, 1);
    await answered.service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(triggered), new Map([["EUR", deals]]), new Set(), new Map([["EUR", new Set()]]));
    assert.equal(answered.updates.some(call => recordOf(call.update.$set)["priceAlerts.$[alert].triggeredAt"] === null), true, name);
  }
});

test("alerta de pret retine magazinul care a declansat-o", async () => {
  const { service, updates } = makeService(true);
  await service.processGuildPriceAlerts(makeNotificationDiscordClient(), guild(alert), new Map([["EUR", [{ title: "Elden Ring", appId: "1245620", salePrice: 25, store: "Epic Games" }]]]));
  assert.equal(updates.some(call => recordOf(call.update.$set)["priceAlerts.$.triggeredStore"] === "Epic Games"), true);
});
