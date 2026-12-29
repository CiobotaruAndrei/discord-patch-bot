import test from "node:test";
import assert from "node:assert/strict";

import { botLanguageOf, currentLanguage, inLanguage, msg, tr, translated } from "../../shared/language/botLanguage.js";
import { createGuildLanguages } from "../../shared/language/guildLanguage.js";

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
  const languages = createGuildLanguages(async () => null);
  languages.remember("limba-1", "ro");
  languages.run("limba-1", () => {
    assert.equal(currentLanguage(), "ro");
    languages.remember("limba-1", "en");
    assert.equal(currentLanguage(), "en");
  });
  assert.equal(languages.run("limba-2", currentLanguage), "ro");
  assert.equal(languages.run(null, currentLanguage), "ro");
  assert.equal(createGuildLanguages(async () => null).run("limba-1", currentLanguage), "ro", "o a doua instanta nu vede limbile primei");
});

test("limba se reciteste numai dupa o schimbare, iar pana atunci ramane ultima cunoscuta", async () => {
  let reads = 0;
  let reachable = true;
  const languages = createGuildLanguages(async guildId => {
    reads += 1;
    if (!reachable) throw new Error("baza de date oprita");
    languages.remember(guildId, "en");
  });
  assert.equal(await languages.runLoaded("limba-3", currentLanguage), "en");
  await languages.runLoaded("limba-3", currentLanguage);
  assert.equal(reads, 1);
  languages.expire("limba-3");
  reachable = false;
  assert.equal(await languages.runLoaded("limba-3", currentLanguage), "en");
  assert.equal(reads, 2, "dupa schimbare limba se citeste din nou");
});

test("o baza de date care nu raspunde nu tine comanda pe loc", async () => {
  const started = Date.now();
  const languages = createGuildLanguages(() => new Promise(() => undefined));
  assert.equal(await languages.runLoaded("limba-4", currentLanguage), "ro");
  assert.ok(Date.now() - started < 3_000);
});
