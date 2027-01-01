import test from "node:test";
import assert from "node:assert/strict";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { findHiddenFailures } from "./honestAnswers.js";

const SANCTIONS = ["/ban", "/kick", "/mute add", "/timeout add", "/warn add"];
const RECORDS_INTENT = [...SANCTIONS, ...SANCTIONS.filter(name => name !== "/ban").map(name => `${name} -> moderation-appeal:accept`), "/mute remove", "/timeout remove", "/lock-channel", "/unlock-channel"];
const INTENT_NOT_RECORDED = Object.fromEntries(RECORDS_INTENT.flatMap(name => ["findOneAndUpdate", "updateOne"].map(operation =>
  [`${name}: operationJournal.${operation}`, "comanda s-a executat intreaga; intentia notata conteaza doar daca botul se opreste la mijloc"])));

const EXPLAINED: Readonly<Record<string, string>> = {
  ...INTENT_NOT_RECORDED,
  "/deal-score: dealPriceSnapshots.bulkWrite": "pretul de acum se arata corect; lipseste doar din istoricul viitor",
  "/game overview: dealPriceSnapshots.bulkWrite": "pretul de acum se arata corect; lipseste doar din istoricul viitor",
  "/latest update: systems.findOneAndUpdate": "se pierde doar durata estimata a cautarii urmatoare",
  "/player-count game: playerCountHistory.find": "raspunsul scrie ca varful si directia sunt indisponibile",
  "/player-count game: playerCountRecords.find": "raspunsul scrie ca recordul este indisponibil",
  "/player-count game: playerCountSnapshots.find": "numarul de jucatori se cere direct de la Steam",
  "/report bug: adminalertcooldowns.findOneAndUpdate": "raportul este salvat, iar alerta pleaca fara limita dintre alerte",
  "/report complaint: adminalertcooldowns.findOneAndUpdate": "reclamatia este salvata, iar alerta pleaca fara limita dintre alerte",
  "/review-trend game: reviewTrendSnapshots.updateOne": "calitatea de acum se arata corect; lipseste doar din istoricul viitor",
  "/start player-count: guildPlayerCountWatch.updateOne": "modulul este pornit; linia de start o pune prima verificare",
  "/start reduceri: dealPriceSnapshots.bulkWrite": "modulul este pornit; preturile lipsesc doar din istoricul viitor",
  "/top active games: playerCountSnapshots.find": "numarul de jucatori se cere direct de la Steam",
  "/youtube unsubscribe: guildSeenYoutube.deleteMany": "canalul nu mai este urmarit; raman doar videoclipurile insemnate ca vazute"
};

const ready = mongoIsReachable("discord-patch-bot-itest-honest-answers");
let simulation: CommandSimulation | undefined;

test("cand o citire sau o scriere esueaza, comanda nu raspunde ca si cum ar fi reusit", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  simulation = await startCommandSimulation();
  assert.deepEqual((await findHiddenFailures(simulation)).sort(), Object.keys(EXPLAINED).sort(), "raspunsul ascunde o eroare; daca nu induce in eroare, trece operatia aici cu motivul");
});

test.after(async () => { await simulation?.close(); });
