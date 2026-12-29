import test from "node:test";
import assert from "node:assert/strict";

import { acceptedReply, failureText, isRefusal, notice, refusal, success, warning } from "../../shared/commandReply.js";
import { UserFacingError } from "../../shared/errors.js";
import { inLanguage } from "../../shared/language/botLanguage.js";

test("prefixul raspunsului urmeaza limba serverului", () => {
  const shown = (): string[] => [success("x"), notice("x"), warning("x"), failureText("x")];
  assert.deepEqual(inLanguage("ro", shown), ["OK: x", "Info: x", "Atentie: x", "Eroare: x"]);
  assert.deepEqual(inLanguage("en", shown), ["OK: x", "Info: x", "Warning: x", "Error: x"]);
});

test("un mesaj care numeste deja eroarea nu primeste prefixul de doua ori", () => {
  assert.equal(failureText("Eroare la salvare."), "Eroare la salvare.");
});

test("un raspuns reusit trece mai departe, iar un refuz este aruncat", () => {
  assert.equal(acceptedReply(success("gata")), "OK: gata");
  const refused = refusal("nu se poate");
  assert.throws(() => acceptedReply(refused), error => error === refused);
});

test("refuzul se deosebeste de o eroare explicata, care are o cauza", () => {
  assert.equal(isRefusal(refusal("nu se poate")), true);
  assert.equal(isRefusal(new UserFacingError("nu a mers", { cause: new Error("mongo") })), false);
  assert.equal(isRefusal(new Error("mongo")), false);
});
