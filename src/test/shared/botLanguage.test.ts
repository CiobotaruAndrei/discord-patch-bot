import test from "node:test";
import assert from "node:assert/strict";

import { botLanguageOf, currentLanguage, inLanguage, msg, tr, translated } from "../../shared/language/botLanguage.js";
import { expireGuildLanguage, guildLanguageIsCurrent, inGuildLanguage, rememberGuildLanguage } from "../../shared/language/guildLanguage.js";
import { loadGuildLanguage } from "../../features/guild-config/guildLanguageLoading.js";

const greeting = (name: string) => tr`DLC nou: ${name}`;

test("textul iese in romana implicit si in engleza cand serverul a ales engleza", async () => {
  assert.equal(greeting("X"), "DLC nou: X");
  assert.equal(inLanguage("en", () => greeting("X")), "New DLC: X");
  assert.equal(await inLanguage("en", async () => { await Promise.resolve(); return greeting("$& {0}"); }), "New DLC: $& {0}", "limba tine peste await, iar valorile raman exact cum sunt");
  assert.equal(greeting("X"), "DLC nou: X", "limba unui server nu ramane pentru urmatorul");
});

test("o limba necunoscuta sau lipsa inseamna romana", () => {
  for (const value of [undefined, null, "", "fr", 3]) assert.equal(botLanguageOf(value), "ro");
  assert.equal(inLanguage("fr", currentLanguage), "ro");
});

test("un text definit la pornire isi alege limba abia cand e afisat", () => {
  const label = msg("Moderare");
  assert.equal(inLanguage("en", () => `${label} / ${translated(label)}`), "Moderation / Moderation");
  assert.equal(`${label}`, "Moderare");
  assert.equal(inLanguage("en", () => translated("text fara traducere")), "text fara traducere");
});

test("limba serverului se schimba si pentru o actiune deja inceputa, fara sa atinga alte servere", () => {
  rememberGuildLanguage("limba-1", "ro");
  inGuildLanguage("limba-1", () => {
    assert.equal(currentLanguage(), "ro");
    rememberGuildLanguage("limba-1", "en");
    assert.equal(currentLanguage(), "en");
  });
  assert.equal(inGuildLanguage("limba-2", currentLanguage), "ro");
  assert.equal(inGuildLanguage(null, currentLanguage), "ro");
});

test("limba se reciteste numai dupa o schimbare, iar pana atunci ramane ultima cunoscuta", async () => {
  let reads = 0;
  const read = async (guildId: string) => { reads += 1; rememberGuildLanguage(guildId, "en"); return null; };
  await loadGuildLanguage(read, "limba-3");
  await loadGuildLanguage(read, "limba-3");
  assert.equal(reads, 1);
  expireGuildLanguage("limba-3");
  assert.equal(guildLanguageIsCurrent("limba-3"), false);
  await loadGuildLanguage(async () => { throw new Error("baza de date oprita"); }, "limba-3");
  assert.equal(inGuildLanguage("limba-3", currentLanguage), "en");
});

test("o baza de date care nu raspunde nu tine comanda pe loc", async () => {
  const started = Date.now();
  await loadGuildLanguage(() => new Promise(() => undefined), "limba-4");
  assert.ok(Date.now() - started < 3_000);
});
